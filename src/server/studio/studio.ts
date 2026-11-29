import { resolveTxt } from "node:dns/promises";
import { Prisma, type CreatorProfile } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import { audit } from "../audit";
import { getSetting } from "../settings";
import { encryptSecret, maskSecret } from "../crypto/secrets";
import { generateToken } from "../crypto/tokens";
import { isValidAddress } from "../payments/solana";
import { assertPublicUrl } from "../ai/url-guard";
import { CURRENCIES, isCurrency, parseAmount, type Currency } from "@/lib/money";
import { PRODUCT_TYPES } from "../catalog/catalog";
import { balancesFor } from "../billing/ledger";
import { UPLOAD_PATH_RE } from "../storage/uploads";

export class StudioError extends Error {
  constructor(public readonly code: string, public readonly status = 422, public readonly details?: Record<string, string>) {
    super(code);
  }
}

function parse<T extends z.ZodType>(schema: T, raw: unknown): z.infer<T> {
  const r = schema.safeParse(raw);
  if (!r.success) {
    const details: Record<string, string> = {};
    for (const i of r.error.issues) details[String(i.path[0] ?? "_")] ??= i.message;
    throw new StudioError("validation", 422, details);
  }
  return r.data;
}

const RESERVED = new Set(["admin", "api", "studio", "dashboard", "marketplace", "login", "signup", "support", "help", "settings", "aimarket", "store", "developers", "checkout"]);
const handleSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{2,29}$/, "handle_invalid").refine((h) => !RESERVED.has(h), "handle_reserved");
/** Adresse d'image ou de média : https, ou fichier téléversé sur la plateforme (/api/v1/files/…). */
const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .refine((u) => UPLOAD_PATH_RE.test(u) || (z.url().safeParse(u).success && u.startsWith("https://")), "https_required");
const optionalUrl = z.union([httpsUrl, z.literal("").transform(() => null), z.null()]).optional();

/* ─── Compte créateur ──────────────────────────────────────────────── */

export async function becomeCreator(userId: string, raw: unknown) {
  const data = parse(z.object({ handle: handleSchema, displayName: z.string().trim().min(2).max(60) }), raw);
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, include: { creator: true, wallets: { orderBy: { createdAt: "asc" }, take: 1 } } });
  if (user.creator) return user.creator;
  try {
    return await db.$transaction(async (tx) => {
      // Les ventes sont payées en crypto : le wallet de connexion devient le wallet de réception (modifiable).
      const creator = await tx.creatorProfile.create({ data: { userId, handle: data.handle, displayName: data.displayName, payoutWallet: user.wallets[0]?.address ?? null } });
      for (const role of ["CREATOR", "DEVELOPER"] as const) {
        await tx.userRole.upsert({ where: { userId_role: { userId, role } }, create: { userId, role }, update: {} });
      }
      await audit({ action: "studio.creator_created", actorId: userId, targetType: "creator", targetId: creator.id }, tx);
      return creator;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new StudioError("handle_taken", 409, { handle: "handle_taken" });
    throw e;
  }
}

export async function requireCreator(userId: string): Promise<CreatorProfile> {
  const c = await db.creatorProfile.findUnique({ where: { userId } });
  if (!c) throw new StudioError("not_a_creator", 403);
  return c;
}

export const profileSchema = z.object({
  displayName: z.string().trim().min(2).max(60).optional(),
  bio: z.string().trim().max(2000).optional().nullable(),
  avatarUrl: optionalUrl,
  bannerUrl: optionalUrl,
  website: optionalUrl,
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, "color_invalid").optional(),
  payoutWallet: z.union([z.string().trim().refine(isValidAddress, "wallet_invalid"), z.literal("").transform(() => null), z.null()]).optional(),
  affiliateEnabled: z.boolean().optional(),
  affiliateBps: z.number().int().min(0).max(3000).optional(),
});

export async function updateCreatorProfile(userId: string, raw: unknown) {
  const creator = await requireCreator(userId);
  const data = parse(profileSchema, raw);
  // Le wallet de réception doit appartenir au compte (lié par signature) : impossible de détourner les ventes vers une adresse tierce.
  if (data.payoutWallet) {
    const linked = await db.walletLink.findFirst({ where: { userId, address: data.payoutWallet } });
    if (!linked) throw new StudioError("validation", 422, { payoutWallet: "wallet_not_linked" });
  }
  const updated = await db.creatorProfile.update({ where: { id: creator.id }, data });
  await audit({ action: "studio.profile_updated", actorId: userId, targetType: "creator", targetId: creator.id, metadata: { fields: Object.keys(data) } });
  if ("payoutWallet" in data && data.payoutWallet !== creator.payoutWallet) {
    const { notifySecurity } = await import("../security-notify");
    await notifySecurity(userId, "payout_wallet_changed", data.payoutWallet ?? "—");
  }
  return updated;
}

/* ─── Produits ─────────────────────────────────────────────────────── */

const productSchema = z.object({
  name: z.string().trim().min(2).max(80),
  tagline: z.string().trim().min(5).max(160),
  description: z.string().trim().min(20).max(20_000),
  type: z.enum(PRODUCT_TYPES),
  categoryId: z.string().nullable().optional(),
  logoUrl: optionalUrl,
  features: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
  tags: z.array(z.string().trim().toLowerCase().min(1).max(30)).max(10).default([]),
  documentation: z.string().max(50_000).nullable().optional(),
  demoEnabled: z.boolean().default(true),
  apiEnabled: z.boolean().default(false),
  /** LOCAL : IA téléchargée et exécutée sur le PC de l'acheteur (app de bureau). */
  delivery: z.enum(["REMOTE", "LOCAL"]).default("REMOTE"),
});

function slugify(name: string) {
  return name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "ia";
}

export async function ownedProduct(userId: string, productId: string) {
  const creator = await requireCreator(userId);
  const product = await db.product.findUnique({ where: { id: productId } });
  if (!product || product.creatorId !== creator.id) throw new StudioError("product_not_found", 404);
  return { creator, product };
}

export async function createProduct(userId: string, raw: unknown) {
  const creator = await requireCreator(userId);
  const data = parse(productSchema, raw);
  // Une IA locale tourne chez l'acheteur : pas de démonstration exécutée par la plateforme.
  if (data.delivery === "LOCAL") data.demoEnabled = false;
  const base = slugify(data.name);
  let slug = base;
  for (let i = 2; await db.product.findUnique({ where: { slug } }); i++) slug = `${base}-${i}`;
  const product = await db.product.create({ data: { ...data, slug, creatorId: creator.id } });
  await audit({ action: "studio.product_created", actorId: userId, targetType: "product", targetId: product.id });
  return product;
}

export async function updateProduct(userId: string, productId: string, raw: unknown) {
  const { product } = await ownedProduct(userId, productId);
  if (product.status === "SUSPENDED") throw new StudioError("product_suspended", 403);
  const data = parse(productSchema.partial(), raw);
  // Le mode de livraison ne change plus une fois des versions publiées : les acheteurs en dépendent.
  if (data.delivery && data.delivery !== product.delivery && (await db.productVersion.count({ where: { productId: product.id } })) > 0) {
    throw new StudioError("validation", 422, { delivery: "delivery_locked" });
  }
  if (data.delivery === "LOCAL" || (data.delivery === undefined && product.delivery === "LOCAL")) data.demoEnabled = false;
  // Contenu contrôlé à chaque modification : une fiche publiée ne peut pas devenir interdite après coup.
  const textChanged = (["name", "tagline", "description", "features", "tags", "documentation"] as const).some((k) => data[k] !== undefined);
  if (textChanged) {
    const { aiPolicyReview, heuristicPolicy, listingTexts } = await import("../review/policy");
    const texts = listingTexts({ ...product, ...data } as Parameters<typeof listingTexts>[0]);
    const rules = heuristicPolicy(texts);
    if (rules.status === "failed") throw new StudioError("content_refused", 422, { content: rules.detail });
    const aiPolicy = await getSetting("review.ai_policy");
    if (product.status === "PUBLISHED" && aiPolicy !== "off") {
      const ai = await aiPolicyReview(texts, null, { model: await getSetting("review.ai_model"), required: false });
      if (ai.status === "failed") throw new StudioError("content_refused", 422, { content: ai.detail });
    }
  }
  return db.product.update({ where: { id: product.id }, data });
}

export async function setMedia(userId: string, productId: string, raw: unknown) {
  const { product } = await ownedProduct(userId, productId);
  const items = parse(z.array(z.object({ kind: z.enum(["IMAGE", "VIDEO"]), url: httpsUrl, alt: z.string().max(200).optional() })).max(12), raw);
  await db.$transaction([
    db.productMedia.deleteMany({ where: { productId: product.id } }),
    db.productMedia.createMany({ data: items.map((m, i) => ({ ...m, productId: product.id, sortOrder: i })) }),
  ]);
  return db.productMedia.findMany({ where: { productId: product.id }, orderBy: { sortOrder: "asc" } });
}

/* ─── Connecteurs ──────────────────────────────────────────────────── */

const connectorSchema = z.object({
  name: z.string().trim().min(2).max(60),
  kind: z.enum(["OPENAI_COMPATIBLE", "ANTHROPIC", "HTTP_WEBHOOK", "PLATFORM_PROVIDER"]),
  baseUrl: z.string().trim().url("url_invalid").max(500).nullable().optional(),
  model: z.string().trim().max(120).nullable().optional(),
  providerId: z.string().nullable().optional(),
  secret: z.string().max(500).optional(),
  timeoutMs: z.number().int().min(1000).max(120_000).default(60_000),
});

/** Les secrets sont chiffrés immédiatement ; seule une empreinte masquée est renvoyée. */
export async function createConnector(userId: string, raw: unknown) {
  const creator = await requireCreator(userId);
  const data = parse(connectorSchema, raw);
  if (data.kind === "PLATFORM_PROVIDER") {
    const p = data.providerId ? await db.provider.findUnique({ where: { id: data.providerId } }) : null;
    if (!p || !p.active) throw new StudioError("provider_invalid", 422, { providerId: "provider_invalid" });
  } else if (data.kind !== "ANTHROPIC" && !data.baseUrl) {
    throw new StudioError("validation", 422, { baseUrl: "required" });
  }
  if (data.baseUrl) {
    try {
      await assertPublicUrl(data.baseUrl);
    } catch {
      throw new StudioError("validation", 422, { baseUrl: "unsafe_url" });
    }
  }
  if (data.kind === "ANTHROPIC" && !data.secret) throw new StudioError("validation", 422, { secret: "required" });
  const connector = await db.connector.create({
    data: {
      creatorId: creator.id, name: data.name, kind: data.kind, baseUrl: data.baseUrl ?? null, model: data.model ?? null,
      providerId: data.kind === "PLATFORM_PROVIDER" ? data.providerId : null, timeoutMs: data.timeoutMs,
      secretEncrypted: data.secret ? encryptSecret(data.secret) : null,
      secretHint: data.secret ? maskSecret(data.secret) : null,
    },
  });
  await audit({ action: "studio.connector_created", actorId: userId, targetType: "connector", targetId: connector.id, metadata: { kind: data.kind } });
  return publicConnector(connector);
}

export async function updateConnectorSecret(userId: string, connectorId: string, secret: string) {
  const creator = await requireCreator(userId);
  const c = await db.connector.findUnique({ where: { id: connectorId } });
  if (!c || c.creatorId !== creator.id) throw new StudioError("connector_not_found", 404);
  if (!secret || secret.length > 500) throw new StudioError("validation", 422, { secret: "required" });
  const updated = await db.connector.update({ where: { id: c.id }, data: { secretEncrypted: encryptSecret(secret), secretHint: maskSecret(secret) } });
  await audit({ action: "studio.connector_secret_rotated", actorId: userId, targetType: "connector", targetId: c.id });
  return publicConnector(updated);
}

const connectorUpdateSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  baseUrl: z.string().trim().url("url_invalid").max(500).nullable().optional(),
  model: z.string().trim().max(120).nullable().optional(),
  timeoutMs: z.number().int().min(1000).max(120_000).optional(),
  secret: z.string().min(1).max(500).optional(),
});

/** Mise à jour d'un connecteur (CLI : `aimarket deploy`). Le secret, s'il est fourni, est rechiffré. */
export async function updateConnector(userId: string, connectorId: string, raw: unknown) {
  const creator = await requireCreator(userId);
  const c = await db.connector.findUnique({ where: { id: connectorId } });
  if (!c || c.creatorId !== creator.id) throw new StudioError("connector_not_found", 404);
  const data = parse(connectorUpdateSchema, raw);
  if (data.baseUrl) {
    try {
      await assertPublicUrl(data.baseUrl);
    } catch {
      throw new StudioError("validation", 422, { baseUrl: "unsafe_url" });
    }
  }
  const { secret, ...fields } = data;
  const updated = await db.connector.update({
    where: { id: c.id },
    data: { ...fields, ...(secret ? { secretEncrypted: encryptSecret(secret), secretHint: maskSecret(secret) } : {}) },
  });
  if (secret) await audit({ action: "studio.connector_secret_rotated", actorId: userId, targetType: "connector", targetId: c.id });
  return publicConnector(updated);
}

export async function listConnectors(userId: string) {
  const creator = await requireCreator(userId);
  const rows = await db.connector.findMany({ where: { creatorId: creator.id }, orderBy: { createdAt: "desc" } });
  return rows.map(publicConnector);
}

/* ─── Lecture (CLI et Studio) ──────────────────────────────────────── */

export async function listMyProducts(userId: string) {
  const creator = await requireCreator(userId);
  return db.product.findMany({
    where: { creatorId: creator.id },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true, slug: true, name: true, status: true, delivery: true, rejectionReason: true, salesCount: true, usersCount: true, updatedAt: true,
      activeVersion: { select: { version: true } },
      _count: { select: { plans: true } },
    },
  });
}

export async function getMyProduct(userId: string, productId: string) {
  const { product } = await ownedProduct(userId, productId);
  const full = await db.product.findUniqueOrThrow({
    where: { id: product.id },
    include: {
      versions: {
        orderBy: { createdAt: "desc" },
        select: {
          id: true, version: true, status: true, connectorId: true, config: true, changelog: true, createdAt: true,
          package: { select: { id: true, status: true, runtime: true, config: true, checks: true, reviewNote: true, files: { select: { id: true, path: true, sha256Plain: true, sha256Encrypted: true, hosting: true, uploadedBytes: true, encryptedSize: true } } } },
        },
      },
      plans: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      media: { orderBy: { sortOrder: "asc" }, select: { kind: true, url: true, alt: true } },
      category: { select: { slug: true } },
    },
  });
  return full;
}

export async function productUsage(userId: string, productId: string, limit = 50) {
  const { product } = await ownedProduct(userId, productId);
  return db.usageEvent.findMany({
    where: { productId: product.id },
    orderBy: { createdAt: "desc" },
    take: Math.min(200, Math.max(1, limit)),
    select: { id: true, createdAt: true, status: true, units: true, latencyMs: true, errorCode: true, isPlayground: true, inputTokens: true, outputTokens: true, costMicros: true },
  });
}

export function publicConnector<T extends { secretEncrypted: string | null }>(c: T) {
  const { secretEncrypted, ...rest } = c;
  return { ...rest, hasSecret: Boolean(secretEncrypted) };
}

/* ─── Versions ─────────────────────────────────────────────────────── */

const versionSchema = z.object({
  version: z.string().trim().regex(/^\d+\.\d+(\.\d+)?$/, "version_invalid"),
  changelog: z.string().max(5000).optional(),
  connectorId: z.string(),
  config: z.object({
    systemPrompt: z.string().max(20_000).optional(),
    model: z.string().max(120).optional(),
    maxTokens: z.number().int().min(1).max(64_000).optional(),
    temperature: z.number().min(0).max(2).optional(),
  }).default({}),
  activate: z.boolean().default(true),
});

export async function createVersion(userId: string, productId: string, raw: unknown) {
  const { creator, product } = await ownedProduct(userId, productId);
  const data = parse(versionSchema, raw);
  const connector = await db.connector.findUnique({ where: { id: data.connectorId } });
  if (!connector || connector.creatorId !== creator.id) throw new StudioError("validation", 422, { connectorId: "connector_invalid" });
  try {
    return await db.$transaction(async (tx) => {
      const v = await tx.productVersion.create({
        data: { productId: product.id, version: data.version, changelog: data.changelog, connectorId: connector.id, config: data.config, status: data.activate ? "ACTIVE" : "DRAFT" },
      });
      if (data.activate) {
        await tx.productVersion.updateMany({ where: { productId: product.id, status: "ACTIVE", NOT: { id: v.id } }, data: { status: "ARCHIVED" } });
        await tx.product.update({ where: { id: product.id }, data: { activeVersionId: v.id } });
      }
      return v;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new StudioError("validation", 422, { version: "version_exists" });
    throw e;
  }
}

export async function activateVersion(userId: string, productId: string, versionId: string) {
  const { product } = await ownedProduct(userId, productId);
  const v = await db.productVersion.findUnique({ where: { id: versionId } });
  if (!v || v.productId !== product.id) throw new StudioError("version_not_found", 404);
  await db.$transaction([
    db.productVersion.updateMany({ where: { productId: product.id, status: "ACTIVE" }, data: { status: "ARCHIVED" } }),
    db.productVersion.update({ where: { id: v.id }, data: { status: "ACTIVE" } }),
    db.product.update({ where: { id: product.id }, data: { activeVersionId: v.id } }),
  ]);
}

/* ─── Offres tarifaires ────────────────────────────────────────────── */

export const planSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    description: z.string().max(500).optional(),
    kind: z.enum(["SUBSCRIPTION", "ONE_TIME", "USAGE", "FREE"]),
    currency: z.enum(["USDC", "SOL"], { message: "currency_crypto_only" }),
    /** Saisie décimale (« 19.99 ») convertie sans flottant. */
    price: z.string().max(20).default("0"),
    interval: z.enum(["MONTH", "YEAR"]).nullable().optional(),
    trialDays: z.number().int().min(0).max(90).default(0),
    unitName: z.string().trim().min(1).max(30).default("requête"),
    minQuantity: z.number().int().min(1).max(100_000).default(1),
    requestQuota: z.number().int().min(1).max(10_000_000).nullable().optional(),
    includedUnits: z.number().int().min(0).max(10_000_000).default(0),
    licenseDays: z.number().int().min(1).max(3650).nullable().optional(),
    seats: z.number().int().min(1).max(1000).default(1),
    features: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
    apiAccess: z.boolean().default(false),
    active: z.boolean().default(true),
    sortOrder: z.number().int().min(0).max(100).default(0),
  })
  .superRefine((p, ctx) => {
    if (p.kind === "SUBSCRIPTION" && !p.interval) ctx.addIssue({ code: "custom", path: ["interval"], message: "required" });
    if (p.kind !== "SUBSCRIPTION" && p.trialDays > 0) ctx.addIssue({ code: "custom", path: ["trialDays"], message: "trial_subscription_only" });
    // Jamais d'usage illimité : tout plan hors paiement à l'usage a un quota de requêtes.
    if (p.kind === "FREE" && p.price !== "0" && p.price !== "") ctx.addIssue({ code: "custom", path: ["price"], message: "free_must_be_zero" });
    if (p.kind === "FREE" && (p.requestQuota ?? 0) > 1000) ctx.addIssue({ code: "custom", path: ["requestQuota"], message: "free_quota_too_high" });
  });

export async function upsertPlan(userId: string, productId: string, planId: string | null, raw: unknown) {
  const { product } = await ownedProduct(userId, productId);
  const p = parse(planSchema, raw);
  if (product.delivery === "LOCAL") {
    // IA locale : exécutée sur le matériel de l'acheteur, sans coût pour la plateforme ; pas de paiement à l'usage.
    if (p.kind === "USAGE") throw new StudioError("validation", 422, { kind: "usage_not_for_local" });
    p.requestQuota = null;
    p.includedUnits = 0;
  } else if (p.kind !== "USAGE" && p.requestQuota == null && p.includedUnits === 0) {
    // Jamais d'usage illimité d'une IA exécutée par la plateforme.
    throw new StudioError("validation", 422, { requestQuota: "quota_required" });
  }
  let priceAmount: bigint;
  try {
    priceAmount = p.kind === "FREE" ? 0n : parseAmount(p.price || "0", p.currency as Currency);
  } catch {
    throw new StudioError("validation", 422, { price: "price_invalid" });
  }
  if (p.kind !== "FREE" && priceAmount <= 0n) throw new StudioError("validation", 422, { price: "price_required" });
  const data = {
    name: p.name, description: p.description, kind: p.kind, currency: p.currency, priceAmount,
    interval: p.kind === "SUBSCRIPTION" ? p.interval : null, trialDays: p.trialDays, unitName: p.unitName,
    minQuantity: p.kind === "USAGE" ? p.minQuantity : 1, requestQuota: p.kind === "USAGE" ? null : p.requestQuota ?? null,
    includedUnits: BigInt(p.includedUnits), licenseDays: p.kind === "ONE_TIME" ? p.licenseDays ?? null : null,
    seats: p.seats, features: p.features, apiAccess: p.apiAccess, active: p.active, sortOrder: p.sortOrder,
  };
  if (planId) {
    const existing = await db.plan.findUnique({ where: { id: planId } });
    if (!existing || existing.productId !== product.id) throw new StudioError("plan_not_found", 404);
    // Le prix et le modèle d'une offre déjà vendue ne changent pas : les clients ont payé ces conditions.
    const sold = await db.order.count({ where: { planId, status: "PAID" } });
    if (sold > 0 && (existing.priceAmount !== priceAmount || existing.kind !== p.kind || existing.currency !== p.currency || existing.interval !== data.interval)) {
      throw new StudioError("plan_has_customers", 409);
    }
    return db.plan.update({ where: { id: planId }, data });
  }
  return db.plan.create({ data: { ...data, productId: product.id } });
}

/** Active ou désactive une offre sans toucher à ses conditions (les clients existants gardent leur accès). */
export async function setPlanActive(userId: string, productId: string, planId: string, active: boolean) {
  const { product } = await ownedProduct(userId, productId);
  const existing = await db.plan.findUnique({ where: { id: planId } });
  if (!existing || existing.productId !== product.id) throw new StudioError("plan_not_found", 404);
  const plan = await db.plan.update({ where: { id: planId }, data: { active } });
  await audit({ action: active ? "studio.plan_activated" : "studio.plan_deactivated", actorId: userId, targetType: "plan", targetId: planId });
  return plan;
}

/* ─── Publication et validation ────────────────────────────────────── */

export async function submitForReview(userId: string, productId: string) {
  const { creator, product } = await ownedProduct(userId, productId);
  const problems: Record<string, string> = {};
  const localPending = product.delivery === "LOCAL" && (await db.modelPackage.count({ where: { productId, status: { in: ["CHECKING", "IN_REVIEW", "APPROVED"] } } })) > 0;
  if (!product.activeVersionId && !localPending) problems.version = "active_version_required";
  if ((await db.plan.count({ where: { productId, active: true } })) === 0) problems.plans = "plan_required";
  // Seules les offres payantes exigent un wallet de réception : une offre gratuite ne rapporte rien à recevoir.
  const cryptoPlans = await db.plan.count({ where: { productId, active: true, kind: { not: "FREE" }, currency: { in: ["USDC", "SOL"] } } });
  if (cryptoPlans > 0 && !creator.payoutWallet) problems.payoutWallet = "wallet_required_for_crypto";
  if (Object.keys(problems).length) throw new StudioError("not_ready", 422, problems);
  if (product.status === "SUSPENDED") throw new StudioError("product_suspended", 403);

  const review = await getSetting("products.require_review");
  const updated = await db.product.update({
    where: { id: product.id },
    data: review
      ? { status: "PENDING_REVIEW", rejectionReason: null, reviewChecks: [] }
      : { status: "PUBLISHED", publishedAt: product.publishedAt ?? new Date(), rejectionReason: null },
  });
  await audit({ action: "studio.product_submitted", actorId: userId, targetType: "product", targetId: product.id, metadata: { review } });
  // Vérification automatique de la fiche (essai du connecteur, contenu) : en arrière-plan, reprise par le worker.
  if (review) {
    const { autoReviewProduct } = await import("../review/product-review");
    void autoReviewProduct(product.id).catch((e) => console.error(JSON.stringify({ level: "error", scope: "product-review", productId: product.id, error: e instanceof Error ? e.message : String(e) })));
  }
  return updated;
}

export async function unpublishProduct(userId: string, productId: string) {
  const { product } = await ownedProduct(userId, productId);
  if (product.status !== "PUBLISHED" && product.status !== "PENDING_REVIEW") throw new StudioError("not_published", 409);
  const updated = await db.product.update({ where: { id: product.id }, data: { status: "UNPUBLISHED" } });
  await audit({ action: "studio.product_unpublished", actorId: userId, targetType: "product", targetId: product.id });
  return updated;
}

/* ─── Codes de réduction et promotions ─────────────────────────────── */

const discountSchema = z
  .object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,30}$/, "code_invalid"),
    productId: z.string().nullable().optional(),
    percent: z.number().min(1).max(100).nullable().optional(),
    amountOff: z.string().max(20).nullable().optional(),
    currency: z.string().nullable().optional(),
    maxRedemptions: z.number().int().min(1).max(1_000_000).nullable().optional(),
    autoApply: z.boolean().default(false),
    startsAt: z.coerce.date().nullable().optional(),
    endsAt: z.coerce.date().nullable().optional(),
    active: z.boolean().default(true),
  })
  .superRefine((d, ctx) => {
    if ((d.percent == null) === (d.amountOff == null)) ctx.addIssue({ code: "custom", path: ["percent"], message: "percent_or_amount" });
    if (d.amountOff != null && d.currency !== "USDC" && d.currency !== "SOL") ctx.addIssue({ code: "custom", path: ["currency"], message: "currency_crypto_only" });
    if (d.startsAt && d.endsAt && d.endsAt <= d.startsAt) ctx.addIssue({ code: "custom", path: ["endsAt"], message: "end_before_start" });
  });

export async function upsertDiscount(userId: string, discountId: string | null, raw: unknown) {
  const creator = await requireCreator(userId);
  const d = parse(discountSchema, raw);
  if (d.productId) {
    const p = await db.product.findUnique({ where: { id: d.productId } });
    if (!p || p.creatorId !== creator.id) throw new StudioError("validation", 422, { productId: "product_invalid" });
  }
  const data = {
    code: d.code, productId: d.productId ?? null, percentBps: d.percent != null ? Math.round(d.percent * 100) : null,
    amountOff: d.amountOff != null ? parseAmount(d.amountOff, d.currency as Currency) : null,
    currency: d.amountOff != null ? d.currency! : null, maxRedemptions: d.maxRedemptions ?? null, autoApply: d.autoApply,
    startsAt: d.startsAt ?? null, endsAt: d.endsAt ?? null, active: d.active,
  };
  try {
    if (discountId) {
      const existing = await db.discountCode.findUnique({ where: { id: discountId } });
      if (!existing || existing.creatorId !== creator.id) throw new StudioError("discount_not_found", 404);
      return await db.discountCode.update({ where: { id: discountId }, data });
    }
    return await db.discountCode.create({ data: { ...data, creatorId: creator.id } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new StudioError("validation", 422, { code: "code_taken" });
    throw e;
  }
}

/* ─── Domaine personnalisé ─────────────────────────────────────────── */

const domainSchema = z.string().trim().toLowerCase().regex(/^(?=.{4,253}$)([a-z0-9](-?[a-z0-9])*\.)+[a-z]{2,63}$/, "domain_invalid");

/** Enregistre le domaine et renvoie l'enregistrement TXT à créer chez le registraire. */
export async function setCustomDomain(userId: string, rawDomain: string | null) {
  const creator = await requireCreator(userId);
  if (!rawDomain) {
    return db.creatorProfile.update({ where: { id: creator.id }, data: { customDomain: null, customDomainToken: null, customDomainVerifiedAt: null } });
  }
  const domain = parse(domainSchema, rawDomain);
  const appHost = new URL(process.env.APP_URL ?? "http://localhost:3000").hostname;
  if (domain === appHost || domain.endsWith(`.${appHost}`)) throw new StudioError("validation", 422, { domain: "domain_invalid" });
  try {
    return await db.creatorProfile.update({
      where: { id: creator.id },
      data: { customDomain: domain, customDomainToken: generateToken(16), customDomainVerifiedAt: null },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new StudioError("validation", 422, { domain: "domain_taken" });
    throw e;
  }
}

export async function verifyCustomDomain(userId: string, resolver: (name: string) => Promise<string[][]> = resolveTxt) {
  const creator = await requireCreator(userId);
  if (!creator.customDomain || !creator.customDomainToken) throw new StudioError("no_domain", 409);
  let records: string[][] = [];
  try {
    records = await resolver(`_aimarket.${creator.customDomain}`);
  } catch {
    records = [];
  }
  const ok = records.some((r) => r.join("") === `aimarket-verification=${creator.customDomainToken}`);
  if (!ok) throw new StudioError("dns_record_not_found", 422);
  return db.creatorProfile.update({ where: { id: creator.id }, data: { customDomainVerifiedAt: new Date() } });
}

/* ─── Retraits ─────────────────────────────────────────────────────── */

const payoutSchema = z.object({
  currency: z.enum(["USDC", "SOL"]),
  amount: z.string().max(20),
  method: z.enum(["SOLANA"]).default("SOLANA"),
  destination: z.string().trim().max(200).optional(),
});

/** Solde disponible = dû par la plateforme − retraits en cours de traitement. */
export async function availableBalance(creatorId: string, currency: string): Promise<bigint> {
  const bal = (await balancesFor("creator", creatorId)).find((b) => b.currency === currency)?.balance ?? 0n;
  const pending = await db.payoutRequest.aggregate({
    where: { creatorId, currency, status: { in: ["REQUESTED", "APPROVED"] } },
    _sum: { amount: true },
  });
  return bal - (pending._sum.amount ?? 0n);
}

export async function requestPayout(userId: string, raw: unknown) {
  const creator = await requireCreator(userId);
  const p = parse(payoutSchema, raw);
  const cur = p.currency as Currency;
  let amount: bigint;
  try {
    amount = parseAmount(p.amount, cur);
  } catch {
    throw new StudioError("validation", 422, { amount: "amount_invalid" });
  }
  const minimum = BigInt(await getSetting("payouts.minimum")) * 10n ** BigInt(CURRENCIES[cur].decimals);
  if (amount < minimum) throw new StudioError("validation", 422, { amount: "below_minimum" });

  const destination = creator.payoutWallet ?? "";
  if (!isValidAddress(destination)) throw new StudioError("validation", 422, { method: "wallet_required" });

  return db.$transaction(async (tx) => {
    // Verrou sur le profil : deux demandes simultanées ne peuvent pas dépasser le solde.
    await tx.$queryRaw`SELECT id FROM "CreatorProfile" WHERE id = ${creator.id} FOR UPDATE`;
    const bal = (await balancesFor("creator", creator.id, tx)).find((b) => b.currency === cur)?.balance ?? 0n;
    const pending = await tx.payoutRequest.aggregate({ where: { creatorId: creator.id, currency: cur, status: { in: ["REQUESTED", "APPROVED"] } }, _sum: { amount: true } });
    if (amount > bal - (pending._sum.amount ?? 0n)) throw new StudioError("validation", 422, { amount: "insufficient_balance" });
    const req = await tx.payoutRequest.create({ data: { creatorId: creator.id, currency: cur, amount, method: p.method, destination } });
    await audit({ action: "studio.payout_requested", actorId: userId, targetType: "payout", targetId: req.id, metadata: { amount: amount.toString(), currency: cur } }, tx);
    return req;
  });
}
