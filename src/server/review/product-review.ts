import type { Prisma } from "@prisma/client";
import type Anthropic from "@anthropic-ai/sdk";
import { db } from "../db";
import { audit } from "../audit";
import { getSetting } from "../settings";
import { emitEvent } from "../developers/events";
import type { CheckResult } from "../packages/checks";
import { aiPolicyReview, heuristicPolicy, listingTexts } from "./policy";

export interface ProductReviewOptions {
  aiClient?: Pick<Anthropic, "beta">;
  connectorTest?: (productId: string, userId: string) => Promise<CheckResult>;
}

const TEST_MESSAGE = "Bonjour, ceci est un test automatique de la plateforme. Réponds en une phrase.";

async function connectorSmokeTest(productId: string, userId: string): Promise<CheckResult> {
  const { runProduct, RunError } = await import("../ai/run");
  try {
    const r = await runProduct(productId, { userId }, { messages: [{ role: "user", content: TEST_MESSAGE }] }, "owner_test");
    const out = r.output as { type: string; text?: string; data?: unknown };
    const empty = out.type === "text" ? !out.text?.trim() : out.data === undefined || out.data === null;
    return empty
      ? { name: "connector:test", status: "failed", detail: "le connecteur répond, mais avec une réponse vide" }
      : { name: "connector:test", status: "ok", detail: `réponse reçue${r.model ? ` (${r.model})` : ""}` };
  } catch (e) {
    const code = e instanceof RunError ? e.code : e instanceof Error ? e.message : String(e);
    if (code === "provider_not_configured") return { name: "connector:test", status: "skipped", hold: true, detail: "Configuration requise : fournisseur partenaire non configuré sur la plateforme" };
    if (code === "rate_limited") return { name: "connector:test", status: "skipped", hold: true, detail: "limite d'essais du jour atteinte : nouvel essai par un administrateur" };
    return { name: "connector:test", status: "failed", detail: `l'appel de test du connecteur échoue (${code}) : vérifiez l'adresse, la clé et le modèle` };
  }
}

const summaryOf = (list: CheckResult[]) => list.map((r) => r.detail).join(" · ").slice(0, 1500);

export async function autoReviewProduct(productId: string, opts: ProductReviewOptions = {}) {
  const product = await db.product.findUnique({
    where: { id: productId },
    include: { creator: { select: { userId: true } }, activeVersion: { select: { config: true } }, packages: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, reviewNote: true, version: { select: { version: true } } } } },
  });
  if (!product || product.status !== "PENDING_REVIEW") return null;
  if (!(await getSetting("review.auto"))) return null;

  const checks: CheckResult[] = [];
  if (product.delivery === "LOCAL") {
    const latest = product.packages[0];
    if (!product.activeVersionId) {
      if (latest?.status !== "CHECK_FAILED") return null;
      checks.push({ name: "package", status: "failed", detail: `version ${latest.version.version} refusée par la vérification automatique : ${latest.reviewNote?.replace(/^Refusé par la vérification automatique — /, "") ?? "voir les contrôles du paquet"}` });
    } else checks.push({ name: "package", status: "ok", detail: "version validée et signée" });
  } else {
    checks.push(await (opts.connectorTest ?? connectorSmokeTest)(productId, product.creator.userId));
  }

  const texts = listingTexts(product, product.delivery === "REMOTE" ? ((product.activeVersion?.config ?? {}) as Record<string, unknown>) : undefined);
  checks.push(heuristicPolicy(texts));
  const aiPolicy = await getSetting("review.ai_policy");
  if (aiPolicy !== "off" && checks.every((c) => c.status !== "failed")) {
    checks.push(await aiPolicyReview(texts, null, { model: await getSetting("review.ai_model"), required: aiPolicy === "required", client: opts.aiClient }));
  }

  const failed = checks.filter((c) => c.status === "failed");
  const held = checks.filter((c) => c.status === "skipped" && c.hold);
  const data: Prisma.ProductUpdateInput = { reviewChecks: checks as unknown as Prisma.InputJsonValue };
  let decision: "approve" | "reject" | "hold" = "approve";
  if (failed.length) {
    decision = "reject";
    Object.assign(data, { status: "REJECTED", rejectionReason: `Refusé par la vérification automatique : ${summaryOf(failed)}` });
  } else if (held.length) {
    decision = "hold";
  } else {
    Object.assign(data, { status: "PUBLISHED", publishedAt: product.publishedAt ?? new Date(), rejectionReason: null });
  }
  const { count } = await db.product.updateMany({ where: { id: productId, status: "PENDING_REVIEW" }, data: data as Prisma.ProductUpdateManyMutationInput });
  if (count !== 1) return null;
  await audit({ action: `review.product_${decision}`, targetType: "product", targetId: productId, metadata: { failed: failed.map((c) => c.name), held: held.map((c) => c.name) } });
  if (decision !== "hold") {
    await emitEvent(db, product.creator.userId, decision === "approve" ? "product.approved" : "product.rejected", { productId, reason: decision === "reject" ? summaryOf(failed) : null, automatic: true });
  }
  return decision;
}

export async function runPendingProductReviews(): Promise<number> {
  if (!(await getSetting("review.auto"))) return 0;
  const pending = await db.product.findMany({
    where: { status: "PENDING_REVIEW", updatedAt: { lt: new Date(Date.now() - 60_000) }, reviewChecks: { equals: [] } },
    select: { id: true },
    take: 10,
  });
  let n = 0;
  for (const p of pending) if (await autoReviewProduct(p.id)) n++;
  return n;
}
