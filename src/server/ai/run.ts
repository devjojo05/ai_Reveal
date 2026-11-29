import { z } from "zod";
import { db } from "../db";
import { rateLimit } from "../rate-limit";
import { getSetting } from "../settings";
import { decryptSecret } from "../crypto/secrets";
import { releaseUnits, reserveUnits, type Reservation } from "../billing/entitlements";
import { ConnectorError, driverFor, type ConnectorRuntime, type RunOutput, type VersionConfig } from "./connectors";
import { UnsafeUrlError } from "./url-guard";

export const runInputSchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(32_000) }))
    .min(1)
    .max(50)
    .refine((m) => m.at(-1)?.role === "user", { message: "last_message_must_be_user" })
    .refine((m) => m.reduce((n, x) => n + x.content.length, 0) <= 64_000, { message: "input_too_long" }),
});

export class RunError extends Error {
  constructor(public readonly code: string, public readonly status: number, public readonly retryAfter?: number) {
    super(code);
  }
}

export interface RunActor {
  userId: string;
  apiKeyId?: string;
  /** Limite de requêtes par minute (clé API) ; 30 par défaut en session. */
  perMinute?: number;
}

export type RunMode = "paid" | "playground" | "owner_test";

/**
 * Exécute une IA publiée pour un utilisateur :
 *  1. contrôle d'accès (droit payant/gratuit, démonstration limitée, ou test du créateur) ;
 *  2. limitation de débit ;
 *  3. réservation atomique d'une unité (quota ou crédit), rendue si l'appel échoue ;
 *  4. appel du connecteur avec délai maximal ;
 *  5. journalisation de l'usage et du coût réel (sans stocker le contenu).
 */
export async function runProduct(productId: string, actor: RunActor, rawInput: unknown, mode: RunMode = "paid") {
  const parsed = runInputSchema.safeParse(rawInput);
  if (!parsed.success) throw new RunError(parsed.error.issues[0]?.message ?? "invalid_input", 422);
  const input = parsed.data;

  const product = await db.product.findUnique({
    where: { id: productId },
    include: { creator: true, activeVersion: { include: { connector: { include: { provider: true } } } } },
  });
  if (!product) throw new RunError("product_not_found", 404);
  const isOwner = product.creator.userId === actor.userId;
  if (mode === "owner_test" && !isOwner) throw new RunError("forbidden", 403);
  if (mode !== "owner_test" && product.status !== "PUBLISHED") throw new RunError("product_unavailable", 404);
  if (actor.apiKeyId && !product.apiEnabled) throw new RunError("api_disabled", 403);
  if (mode === "playground" && !product.demoEnabled) throw new RunError("demo_disabled", 403);

  const minute = await rateLimit(`run:${actor.apiKeyId ?? actor.userId}`, actor.perMinute ?? 30, 60_000);
  if (!minute.allowed) {
    await logUsage({ product, actor, status: "RATE_LIMITED", latencyMs: 0, input, mode });
    throw new RunError("rate_limited", 429, minute.retryAfter);
  }

  let reservation: Reservation | null = null;
  if (mode === "playground") {
    const day = new Date().toISOString().slice(0, 10);
    const limit = await getSetting("playground.daily_runs");
    const r = await rateLimit(`play:${actor.userId}:${product.id}:${day}`, limit, 86_400_000);
    if (!r.allowed) {
      await logUsage({ product, actor, status: "QUOTA_EXCEEDED", latencyMs: 0, input, mode });
      throw new RunError("demo_quota_exceeded", 429, r.retryAfter);
    }
  } else if (mode === "owner_test") {
    const r = await rateLimit(`owner-test:${product.id}`, 200, 86_400_000);
    if (!r.allowed) throw new RunError("rate_limited", 429, r.retryAfter);
  } else {
    reservation = await reserveUnits(actor.userId, product.id, 1);
    if (!reservation) {
      await logUsage({ product, actor, status: "QUOTA_EXCEEDED", latencyMs: 0, input, mode });
      throw new RunError("no_access_or_quota", 402);
    }
  }

  const version = product.activeVersion;
  const connector = version?.connector;
  if (!version || !connector) {
    if (reservation) await releaseUnits(reservation);
    throw new RunError("not_configured", 503);
  }

  let runtime: ConnectorRuntime;
  let driverKind = connector.kind;
  if (connector.kind === "PLATFORM_PROVIDER") {
    const p = connector.provider;
    const key = p ? process.env[p.apiKeyEnv] : undefined;
    if (!p || !p.active || !key) {
      if (reservation) await releaseUnits(reservation);
      throw new RunError("provider_not_configured", 503);
    }
    driverKind = p.kind === "PLATFORM_PROVIDER" ? "OPENAI_COMPATIBLE" : p.kind;
    runtime = {
      kind: driverKind, baseUrl: p.baseUrl, model: connector.model ?? p.defaultModel, secret: key, timeoutMs: connector.timeoutMs,
      pricing: { inputMicrosPerMTok: p.inputMicrosPerMTok, outputMicrosPerMTok: p.outputMicrosPerMTok },
    };
  } else {
    runtime = {
      kind: connector.kind, baseUrl: connector.baseUrl, model: connector.model, timeoutMs: connector.timeoutMs,
      secret: connector.secretEncrypted ? decryptSecret(connector.secretEncrypted) : null,
    };
  }

  const started = Date.now();
  let result: RunOutput;
  try {
    result = await driverFor(driverKind).run(runtime, (version.config ?? {}) as VersionConfig, input);
  } catch (err) {
    if (reservation) await releaseUnits(reservation);
    const code =
      err instanceof ConnectorError ? err.code :
      err instanceof UnsafeUrlError ? "unsafe_url" :
      err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError") ? "timeout" : "connector_failed";
    await logUsage({ product, actor, status: "ERROR", latencyMs: Date.now() - started, input, mode, versionId: version.id, errorCode: code, entitlementId: reservation?.entitlementId });
    throw new RunError(code, err instanceof ConnectorError ? err.status : 502);
  }

  // Un connecteur peut facturer plusieurs unités (ex. images multiples) : on débite le complément.
  if (reservation && result.usage.units > 1) {
    const extra = await reserveUnits(actor.userId, product.id, result.usage.units - 1);
    if (!extra) result.usage.units = 1;
  }

  const outputChars = result.output.type === "text" ? result.output.text.length : JSON.stringify(result.output.data).length;
  const event = await logUsage({
    product, actor, status: "OK", latencyMs: Date.now() - started, input, mode, versionId: version.id,
    entitlementId: reservation?.entitlementId, units: result.usage.units, inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens, costMicros: result.usage.costMicros ?? null, outputChars,
  });
  if (actor.apiKeyId) await db.apiKey.update({ where: { id: actor.apiKeyId }, data: { lastUsedAt: new Date() } });
  return { id: event.id, output: result.output, usage: { units: result.usage.units, inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens }, model: result.model };
}

async function logUsage(e: {
  product: { id: string };
  actor: RunActor;
  status: "OK" | "ERROR" | "RATE_LIMITED" | "QUOTA_EXCEEDED" | "DENIED";
  latencyMs: number;
  input: { messages: { content: string }[] };
  mode: RunMode;
  versionId?: string;
  entitlementId?: string;
  errorCode?: string;
  units?: number;
  inputTokens?: number;
  outputTokens?: number;
  costMicros?: bigint | null;
  outputChars?: number;
}) {
  return db.usageEvent.create({
    data: {
      productId: e.product.id,
      userId: e.actor.userId,
      apiKeyId: e.actor.apiKeyId,
      versionId: e.versionId,
      entitlementId: e.entitlementId,
      isPlayground: e.mode !== "paid",
      status: e.status,
      units: e.status === "OK" ? e.units ?? 1 : 0,
      inputTokens: e.inputTokens,
      outputTokens: e.outputTokens,
      costMicros: e.costMicros ?? null,
      latencyMs: e.latencyMs,
      errorCode: e.errorCode,
      inputChars: e.input.messages.reduce((n, m) => n + m.content.length, 0),
      outputChars: e.outputChars ?? 0,
    },
  });
}
