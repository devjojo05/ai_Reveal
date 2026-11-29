import type { Prisma, Role } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import { audit } from "../audit";
import { emitEvent } from "../developers/events";
import { refundOrder } from "../billing/refunds";
import { accounts, post, trialBalance } from "../billing/ledger";
import { revokeAllSessions } from "../auth/sessions";
import { addDays } from "@/lib/pricing";

export class AdminError extends Error {
  constructor(public readonly code: string, public readonly status = 422) {
    super(code);
  }
}

/* ─── Utilisateurs ─────────────────────────────────────────────────── */

export async function listUsers(q: string | undefined, page = 1) {
  const where: Prisma.UserWhereInput = q
    ? { OR: [{ email: { contains: q.toLowerCase() } }, { displayName: { contains: q, mode: "insensitive" } }, { creator: { handle: { contains: q.toLowerCase() } } }, { wallets: { some: { address: q.trim() } } }] }
    : {};
  const [total, users] = await Promise.all([
    db.user.count({ where }),
    db.user.findMany({
      where,
      include: { roles: true, creator: { select: { handle: true } }, wallets: { select: { address: true }, take: 1 } },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * 50,
      take: 50,
    }),
  ]);
  return { total, users };
}

export async function setUserStatus(actorId: string, userId: string, status: "ACTIVE" | "SUSPENDED", reason?: string) {
  if (actorId === userId) throw new AdminError("cannot_suspend_self");
  const target = await db.user.findUniqueOrThrow({ where: { id: userId }, include: { roles: true } });
  if (target.roles.some((r) => r.role === "SUPER_ADMIN")) throw new AdminError("cannot_suspend_super_admin", 403);
  const updated = await db.user.update({ where: { id: userId }, data: { status, suspendedReason: status === "SUSPENDED" ? reason ?? null : null } });
  if (status === "SUSPENDED") await revokeAllSessions(userId);
  await audit({ action: status === "SUSPENDED" ? "admin.user_suspended" : "admin.user_reactivated", actorId, targetType: "user", targetId: userId, metadata: { reason: reason ?? null } });
  return updated;
}

const GRANTABLE: Role[] = ["CREATOR", "DEVELOPER", "ENTERPRISE", "ADMIN"];

export async function setRole(actorId: string, userId: string, role: Role, grant: boolean) {
  if (!GRANTABLE.includes(role)) throw new AdminError("role_not_grantable", 403);
  if (grant) {
    await db.userRole.upsert({ where: { userId_role: { userId, role } }, create: { userId, role, grantedById: actorId }, update: {} });
  } else {
    await db.userRole.deleteMany({ where: { userId, role } });
  }
  await audit({ action: grant ? "admin.role_granted" : "admin.role_revoked", actorId, targetType: "user", targetId: userId, metadata: { role } });
}

/* ─── Produits et modération ───────────────────────────────────────── */

export async function moderateProduct(actorId: string, productId: string, decision: "approve" | "reject" | "suspend" | "feature" | "unfeature", reason?: string) {
  const product = await db.product.findUnique({ where: { id: productId }, include: { creator: true } });
  if (!product) throw new AdminError("product_not_found", 404);
  let data: Prisma.ProductUpdateInput;
  switch (decision) {
    case "approve":
      if (product.status !== "PENDING_REVIEW") throw new AdminError("not_pending", 409);
      if (product.delivery === "LOCAL" && !product.activeVersionId) throw new AdminError("package_not_approved", 409);
      data = { status: "PUBLISHED", publishedAt: product.publishedAt ?? new Date(), rejectionReason: null };
      break;
    case "reject":
      if (!reason) throw new AdminError("reason_required");
      data = { status: "REJECTED", rejectionReason: reason };
      break;
    case "suspend":
      if (!reason) throw new AdminError("reason_required");
      data = { status: "SUSPENDED", rejectionReason: reason };
      break;
    case "feature":
      data = { featuredUntil: addDays(new Date(), 30) };
      break;
    case "unfeature":
      data = { featuredUntil: null };
      break;
  }
  const updated = await db.product.update({ where: { id: productId }, data });
  await audit({ action: `admin.product_${decision}`, actorId, targetType: "product", targetId: productId, metadata: { reason: reason ?? null } });
  if (decision === "approve" || decision === "reject") {
    await emitEvent(db, product.creator.userId, decision === "approve" ? "product.approved" : "product.rejected", { productId, reason: reason ?? null });
  }
  return updated;
}

export const categorySchema = z.object({
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,40}$/),
  nameFr: z.string().trim().min(2).max(60),
  nameEn: z.string().trim().min(2).max(60),
  icon: z.string().max(40).nullable().optional(),
  sortOrder: z.number().int().min(0).max(1000).default(0),
});

export async function upsertCategory(actorId: string, id: string | null, raw: unknown) {
  const data = categorySchema.parse(raw);
  const cat = id ? await db.category.update({ where: { id }, data }) : await db.category.create({ data });
  await audit({ action: "admin.category_saved", actorId, targetType: "category", targetId: cat.id });
  return cat;
}

/* ─── Fournisseurs IA partenaires ──────────────────────────────────── */

export const providerSchema = z.object({
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,40}$/),
  name: z.string().trim().min(2).max(60),
  kind: z.enum(["OPENAI_COMPATIBLE", "ANTHROPIC"]),
  baseUrl: z.string().url(),
  apiKeyEnv: z.string().regex(/^[A-Z][A-Z0-9_]{2,60}$/, "env_name_invalid"),
  defaultModel: z.string().min(1).max(120),
  inputUsdPerMTok: z.number().min(0).max(1000),
  outputUsdPerMTok: z.number().min(0).max(1000),
  active: z.boolean().default(true),
});

export async function upsertProvider(actorId: string, id: string | null, raw: unknown) {
  const p = providerSchema.parse(raw);
  const data = {
    slug: p.slug, name: p.name, kind: p.kind, baseUrl: p.baseUrl, apiKeyEnv: p.apiKeyEnv, defaultModel: p.defaultModel, active: p.active,
    inputMicrosPerMTok: BigInt(Math.round(p.inputUsdPerMTok * 1_000_000)),
    outputMicrosPerMTok: BigInt(Math.round(p.outputUsdPerMTok * 1_000_000)),
  };
  const provider = id ? await db.provider.update({ where: { id }, data }) : await db.provider.create({ data });
  await audit({ action: "admin.provider_saved", actorId, targetType: "provider", targetId: provider.id });
  return provider;
}

export const providerKeyConfigured = (apiKeyEnv: string) => Boolean(process.env[apiKeyEnv]);

/* ─── Retraits des créateurs ───────────────────────────────────────── */

/**
 * Traitement d'une demande de retrait.
 *  SOLANA : l'admin envoie le versement depuis la trésorerie puis saisit la
 *  signature de la transaction.
 * Le registre n'est débité qu'une fois le versement effectué.
 */
export async function processPayout(actorId: string, payoutId: string, action: "pay" | "reject", reference?: string, note?: string) {
  const req = await db.payoutRequest.findUnique({ where: { id: payoutId }, include: { creator: true } });
  if (!req) throw new AdminError("payout_not_found", 404);
  if (req.status !== "REQUESTED" && req.status !== "APPROVED") throw new AdminError("payout_already_processed", 409);

  if (action === "reject") {
    const r = await db.payoutRequest.update({ where: { id: req.id }, data: { status: "REJECTED", note, processedById: actorId, processedAt: new Date() } });
    await audit({ action: "admin.payout_rejected", actorId, targetType: "payout", targetId: req.id, metadata: { note: note ?? null } });
    return r;
  }

  const ref = reference;
  if (!ref || ref.length < 6) throw new AdminError("reference_required");

  return db.$transaction(async (tx) => {
    await post(tx, {
      idempotencyKey: `payout:${req.id}`,
      kind: "PAYOUT",
      description: `Retrait créateur @${req.creator.handle} (${req.method})`,
      metadata: { reference: ref ?? null },
      lines: [
        { account: accounts.creatorPayable(req.creatorId, req.currency), direction: "DEBIT", amount: req.amount },
        { account: accounts.payoutsSent(req.method, req.currency), direction: "CREDIT", amount: req.amount },
      ],
    });
    const r = await tx.payoutRequest.update({ where: { id: req.id }, data: { status: "PAID", reference: ref, note, processedById: actorId, processedAt: new Date() } });
    await audit({ action: "admin.payout_paid", actorId, targetType: "payout", targetId: req.id, metadata: { reference: ref ?? null } }, tx);
    await emitEvent(tx, req.creator.userId, "payout.paid", { payoutId: req.id, amount: req.amount.toString(), currency: req.currency, reference: ref ?? null });
    return r;
  });
}

/* ─── Signalements et litiges ──────────────────────────────────────── */

export const reportSchema = z.object({
  targetType: z.enum(["PRODUCT", "REVIEW", "USER", "STORE"]),
  targetId: z.string().min(1).max(60),
  reason: z.enum(["illegal", "ip_infringement", "fraud", "spam", "harmful", "misleading", "other"]),
  details: z.string().trim().max(2000).optional(),
});

export async function createReport(reporterId: string, raw: unknown) {
  const data = reportSchema.parse(raw);
  const recent = await db.report.count({ where: { reporterId, createdAt: { gt: new Date(Date.now() - 3600_000) } } });
  if (recent >= 10) throw new AdminError("too_many_reports", 429);
  return db.report.create({ data: { ...data, reporterId } });
}

export async function resolveReport(actorId: string, id: string, status: "RESOLVED" | "DISMISSED", resolution: string) {
  const r = await db.report.update({ where: { id }, data: { status, resolution, handledById: actorId, resolvedAt: new Date() } });
  await audit({ action: "admin.report_resolved", actorId, targetType: "report", targetId: id, metadata: { status } });
  return r;
}

export async function openDispute(userId: string, orderId: string, reason: string) {
  const order = await db.order.findUnique({ where: { id: orderId } });
  if (!order || order.buyerId !== userId) throw new AdminError("order_not_found", 404);
  if (order.status !== "PAID") throw new AdminError("order_not_disputable", 409);
  if (await db.dispute.findFirst({ where: { orderId, status: "OPEN" } })) throw new AdminError("dispute_exists", 409);
  if (reason.trim().length < 10) throw new AdminError("reason_required");
  return db.dispute.create({ data: { orderId, openedById: userId, reason: reason.trim().slice(0, 2000) } });
}

export async function resolveDispute(actorId: string, id: string, decision: "refund" | "reject", resolution: string, externalReference?: string) {
  const d = await db.dispute.findUnique({ where: { id } });
  if (!d || d.status !== "OPEN") throw new AdminError("dispute_not_open", 409);
  if (decision === "refund") await refundOrder(d.orderId, actorId, { reason: `Litige : ${resolution}`, externalReference });
  const r = await db.dispute.update({
    where: { id },
    data: { status: decision === "refund" ? "REFUNDED" : "REJECTED", resolution, handledById: actorId, resolvedAt: new Date() },
  });
  await audit({ action: "admin.dispute_resolved", actorId, targetType: "dispute", targetId: id, metadata: { decision } });
  return r;
}

/* ─── Statistiques globales ────────────────────────────────────────── */

export async function platformStats(days = 30) {
  const from = new Date(Date.now() - days * 86_400_000);
  const [users, creators, products, pending, ordersByCur, revenue, usage, openReports, openDisputes, payoutsPending, tb, gpuCost] = await Promise.all([
    db.user.count({ where: { status: { not: "DELETED" } } }),
    db.creatorProfile.count(),
    db.product.groupBy({ by: ["status"], _count: true }),
    db.product.count({ where: { status: "PENDING_REVIEW" } }),
    db.order.groupBy({ by: ["currency"], where: { status: "PAID", paidAt: { gte: from }, total: { gt: 0n } }, _sum: { total: true }, _count: true }),
    db.ledgerAccount.findMany({ where: { code: { startsWith: "platform:" } }, select: { code: true, currency: true, balance: true } }),
    db.usageEvent.groupBy({ by: ["status"], where: { createdAt: { gte: from } }, _count: true }),
    db.report.count({ where: { status: "OPEN" } }),
    db.dispute.count({ where: { status: "OPEN" } }),
    db.payoutRequest.count({ where: { status: { in: ["REQUESTED", "APPROVED"] } } }),
    trialBalance(),
    db.$queryRaw<{ micros: bigint | null }[]>`
      SELECT SUM(u."costMicros")::bigint AS micros FROM "UsageEvent" u
      JOIN "ProductVersion" v ON v.id = u."versionId" JOIN "Connector" c ON c.id = v."connectorId"
      WHERE c.kind = 'PLATFORM_PROVIDER' AND u."createdAt" >= ${from}`,
  ]);
  return {
    users, creators, pending, openReports, openDisputes, payoutsPending,
    products: Object.fromEntries(products.map((p) => [p.status, p._count])),
    gmv: ordersByCur.map((o) => ({ currency: o.currency, total: o._sum.total ?? 0n, count: o._count })),
    platformAccounts: revenue,
    usage: Object.fromEntries(usage.map((u) => [u.status, u._count])),
    ledgerBalanced: tb.every((r) => r.balanced),
    providerCostMicros: gpuCost[0]?.micros ?? 0n,
  };
}
