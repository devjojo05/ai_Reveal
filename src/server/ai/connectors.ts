import { createHmac } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import type { ConnectorKind } from "@prisma/client";
import { assertPublicUrl, guardedFetch } from "./url-guard";

/**
 * Couche universelle d'exécution. Chaque type de connecteur implémente la même
 * interface : ajouter un fournisseur = ajouter un pilote, sans toucher au reste.
 */

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface RunInput {
  messages: ChatMessage[];
}

export interface VersionConfig {
  systemPrompt?: string;
  model?: string;
  maxTokens?: number;
  temperature?: number;
}

export interface ConnectorRuntime {
  kind: ConnectorKind;
  baseUrl: string | null;
  model: string | null;
  secret: string | null;
  timeoutMs: number;
  /** Tarifs connus du fournisseur, en micro-USD par million de jetons. */
  pricing?: { inputMicrosPerMTok: bigint; outputMicrosPerMTok: bigint } | null;
}

export interface RunOutput {
  output: { type: "text"; text: string } | { type: "json"; data: unknown };
  usage: { inputTokens?: number; outputTokens?: number; units: number; costMicros?: bigint | null };
  model?: string;
}

export class ConnectorError extends Error {
  constructor(public readonly code: string, message?: string, public readonly status = 502) {
    super(message ?? code);
  }
}

export interface Driver {
  run(rt: ConnectorRuntime, cfg: VersionConfig, input: RunInput): Promise<RunOutput>;
}

function costFrom(pricing: ConnectorRuntime["pricing"], inTok?: number, outTok?: number): bigint | null {
  if (!pricing || inTok == null || outTok == null) return null;
  // Arrondi supérieur : on ne sous-estime jamais un coût.
  const total = BigInt(inTok) * pricing.inputMicrosPerMTok + BigInt(outTok) * pricing.outputMicrosPerMTok;
  return (total + 999_999n) / 1_000_000n;
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new ConnectorError("bad_response", `Réponse non JSON (HTTP ${res.status})`);
  }
}

/* ─── API compatible OpenAI (OpenAI, Mistral, Groq, Together, Ollama, vLLM…) ─── */

const openAiCompatible: Driver = {
  async run(rt, cfg, input) {
    if (!rt.baseUrl) throw new ConnectorError("misconfigured", "URL de base manquante", 500);
    const url = await assertPublicUrl(`${rt.baseUrl.replace(/\/+$/, "")}/chat/completions`);
    const model = cfg.model || rt.model;
    if (!model) throw new ConnectorError("misconfigured", "Modèle manquant", 500);
    const messages = [
      ...(cfg.systemPrompt ? [{ role: "system", content: cfg.systemPrompt }] : []),
      ...input.messages,
    ];
    const res = await guardedFetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(rt.secret ? { authorization: `Bearer ${rt.secret}` } : {}) },
      body: JSON.stringify({ model, messages, max_tokens: cfg.maxTokens ?? 1024, ...(cfg.temperature != null ? { temperature: cfg.temperature } : {}) }),
      signal: AbortSignal.timeout(rt.timeoutMs),
      redirect: "error",
    });
    const json = (await readJson(res)) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      error?: { message?: string };
    };
    if (!res.ok) throw new ConnectorError(res.status === 429 ? "provider_rate_limited" : "provider_error", json.error?.message ?? `HTTP ${res.status}`);
    const text = json.choices?.[0]?.message?.content;
    if (typeof text !== "string") throw new ConnectorError("bad_response", "Réponse sans contenu");
    const inTok = json.usage?.prompt_tokens;
    const outTok = json.usage?.completion_tokens;
    return { output: { type: "text", text }, usage: { inputTokens: inTok, outputTokens: outTok, units: 1, costMicros: costFrom(rt.pricing, inTok, outTok) }, model };
  },
};

/* ─── Anthropic (SDK officiel) ─────────────────────────────────────── */

export const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";

/** Tarifs publics Anthropic (micro-USD par million de jetons), pour estimer le coût réel. */
export const ANTHROPIC_PRICING: Record<string, { in: bigint; out: bigint }> = {
  "claude-fable-5-2": { in: 8_000_000n, out: 40_000_000n },
  "claude-opus-5-5": { in: 4_000_000n, out: 20_000_000n },
  "claude-opus-5": { in: 5_000_000n, out: 25_000_000n },
  "claude-sonnet-5-5": { in: 2_000_000n, out: 10_000_000n },
  "claude-sonnet-5": { in: 2_000_000n, out: 10_000_000n },
  "claude-haiku-5-5": { in: 100_000n, out: 500_000n },
};

/** Modèles qui acceptent le repli automatique côté serveur en cas de refus. */
const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);

const anthropicDriver: Driver = {
  async run(rt, cfg, input) {
    if (!rt.secret) throw new ConnectorError("misconfigured", "Clé API Anthropic manquante", 500);
    const model = cfg.model || rt.model || DEFAULT_ANTHROPIC_MODEL;
    const client = new Anthropic({ apiKey: rt.secret, timeout: rt.timeoutMs, maxRetries: 1, ...(rt.baseUrl ? { baseURL: rt.baseUrl } : {}) });
    let response;
    try {
      response = await client.beta.messages.create({
        model,
        max_tokens: cfg.maxTokens ?? 4096,
        ...(cfg.systemPrompt ? { system: cfg.systemPrompt } : {}),
        messages: input.messages,
        ...(FALLBACK_MODELS.has(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      });
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) throw new ConnectorError("provider_rate_limited", err.message);
      if (err instanceof Anthropic.AuthenticationError) throw new ConnectorError("provider_auth_failed", "Clé API refusée par Anthropic");
      if (err instanceof Anthropic.APIConnectionError) throw new ConnectorError("provider_unreachable", err.message);
      if (err instanceof Anthropic.APIError) throw new ConnectorError("provider_error", err.message);
      throw err;
    }
    if (response.stop_reason === "refusal") throw new ConnectorError("refusal", "Le modèle a refusé de répondre à cette demande.", 422);
    const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    const price = ANTHROPIC_PRICING[model];
    const inTok = response.usage.input_tokens;
    const outTok = response.usage.output_tokens;
    return {
      output: { type: "text", text },
      usage: {
        inputTokens: inTok,
        outputTokens: outTok,
        units: 1,
        costMicros: costFrom(rt.pricing ?? (price ? { inputMicrosPerMTok: price.in, outputMicrosPerMTok: price.out } : null), inTok, outTok),
      },
      model,
    };
  },
};

/* ─── Serveur du créateur (HTTP signé HMAC) ────────────────────────── */

export function signRequest(secret: string, timestamp: number, body: string) {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

const webhookDriver: Driver = {
  async run(rt, cfg, input) {
    if (!rt.baseUrl) throw new ConnectorError("misconfigured", "URL du serveur manquante", 500);
    const url = await assertPublicUrl(rt.baseUrl);
    const body = JSON.stringify({ input, config: { model: cfg.model ?? rt.model, maxTokens: cfg.maxTokens, systemPrompt: cfg.systemPrompt } });
    const ts = Math.floor(Date.now() / 1000);
    const res = await guardedFetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(rt.secret ? { "aim-signature": `t=${ts},v1=${signRequest(rt.secret, ts, body)}` } : {}),
      },
      body,
      signal: AbortSignal.timeout(rt.timeoutMs),
      redirect: "error",
    });
    const json = (await readJson(res)) as {
      output?: unknown;
      usage?: { units?: number; inputTokens?: number; outputTokens?: number; costMicros?: number };
      error?: string;
    };
    if (!res.ok) throw new ConnectorError("provider_error", json.error ?? `HTTP ${res.status}`);
    if (json.output === undefined) throw new ConnectorError("bad_response", "Champ « output » manquant");
    const units = Math.max(1, Math.min(1000, Math.floor(json.usage?.units ?? 1)));
    return {
      output: typeof json.output === "string" ? { type: "text", text: json.output } : { type: "json", data: json.output },
      usage: {
        units,
        inputTokens: json.usage?.inputTokens,
        outputTokens: json.usage?.outputTokens,
        costMicros: json.usage?.costMicros != null ? BigInt(Math.max(0, Math.floor(json.usage.costMicros))) : null,
      },
    };
  },
};

const DRIVERS: Record<ConnectorKind, Driver> = {
  OPENAI_COMPATIBLE: openAiCompatible,
  ANTHROPIC: anthropicDriver,
  HTTP_WEBHOOK: webhookDriver,
  // Fournisseur partenaire : même protocole, clé et tarifs fournis par la plateforme.
  PLATFORM_PROVIDER: openAiCompatible,
};

export function driverFor(kind: ConnectorKind): Driver {
  return DRIVERS[kind];
}
