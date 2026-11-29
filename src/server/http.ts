import { createHash, randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { env } from "./env";
import { AuthError } from "./auth/service";
import { BillingError } from "./billing/orders";
import { StudioError } from "./studio/studio";
import { AdminError } from "./admin/admin";
import { AccountError } from "./account/account";
import { RunError } from "./ai/run";
import { UnsafeUrlError } from "./ai/url-guard";
import { getCurrentSession, getCurrentUser } from "./auth/current";
import { authenticateApiKey, type ApiScope } from "./developers/api-keys";
import { rateLimit } from "./rate-limit";
import { DeviceError } from "./developers/device";
import { UploadError } from "./storage/uploads";
import { PackageError } from "./packages/common";
import { hasPermission, type Permission } from "@/lib/rbac";
import type { SessionUser } from "./auth/sessions";

/**
 * Outils communs aux routes de l'API REST (/api/v1/…).
 * Format d'erreur unique : { error: { code, details?, retryAfter? } }
 * Les montants (BigInt) sont sérialisés en chaînes : aucun arrondi flottant.
 */

const replacer = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

export function ok<T>(data: T, init?: ResponseInit) {
  return new NextResponse(JSON.stringify({ data }, replacer), {
    ...init,
    headers: { "content-type": "application/json; charset=utf-8", ...(init?.headers ?? {}) },
  });
}

export function apiError(code: string, status: number, extra?: { details?: unknown; retryAfter?: number }) {
  const headers = new Headers();
  if (extra?.retryAfter) headers.set("Retry-After", String(extra.retryAfter));
  return NextResponse.json({ error: { code, ...extra } }, { status, headers });
}

const MAX_JSON_BYTES = 64 * 1024;

export class HttpError extends Error {
  constructor(public readonly status: number, public readonly code: string) {
    super(code);
  }
}

/** Lit un corps JSON en limitant sa taille. */
export async function readJson(req: NextRequest): Promise<unknown> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) throw new HttpError(415, "unsupported_media_type");
  const text = await req.text();
  if (Buffer.byteLength(text) > MAX_JSON_BYTES) throw new HttpError(413, "payload_too_large");
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "invalid_json");
  }
}

/**
 * Protection CSRF des routes authentifiées par cookie : toute requête qui
 * modifie des données doit venir de notre propre origine.
 */
export function assertSameOrigin(req: NextRequest): void {
  const allowed = new Set([new URL(env().APP_URL).origin, req.nextUrl.origin]);
  const origin = req.headers.get("origin");
  if (origin) {
    if (!allowed.has(origin)) throw new HttpError(403, "bad_origin");
    return;
  }
  if (req.headers.get("sec-fetch-site") === "same-origin") return;
  throw new HttpError(403, "bad_origin");
}

/**
 * Clé réseau du client pour la limitation de débit : IP hachée (on ne stocke
 * pas l'IP en clair). En production, l'application doit être derrière un
 * proxy qui renseigne X-Forwarded-For. On prend la DERNIÈRE valeur, celle
 * ajoutée par le proxy : les premières sont fournies par le client.
 */
export function clientKey(req: NextRequest): string {
  const ip = req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || req.headers.get("x-real-ip") || "local";
  return createHash("sha256").update(`ip:${ip}`).digest("hex").slice(0, 32);
}

const AUTH_STATUS: Record<AuthError["code"], number> = {
  validation: 422,
  email_taken: 409,
  account_suspended: 403,
  token_invalid: 400,
  rate_limited: 429,
  signup_disabled: 403,
  wallet_invalid: 422,
  nonce_invalid: 400,
  signature_invalid: 401,
};

const DOMAIN_MESSAGES: Record<string, number> = {
  not_a_customer: 403,
  own_product: 403,
  too_many_keys: 409,
  too_many_webhooks: 409,
  commission_not_available: 409,
};

function toResponse(err: unknown): Response {
  if (err instanceof HttpError) return apiError(err.code, err.status);
  if (err instanceof AuthError) return apiError(err.code, AUTH_STATUS[err.code], { details: err.details, retryAfter: err.retryAfter });
  if (err instanceof StudioError) return apiError(err.code, err.status, { details: err.details });
  if (err instanceof BillingError || err instanceof AdminError || err instanceof AccountError) return apiError(err.code, err.status);
  if (err instanceof RunError) return apiError(err.code, err.status, { retryAfter: err.retryAfter });
  if (err instanceof UnsafeUrlError) return apiError("unsafe_url", 422);
  if (err instanceof DeviceError || err instanceof UploadError) return apiError(err.code, err.status);
  if (err instanceof PackageError) return apiError(err.code, err.status, { details: err.details });
  if (err instanceof ZodError) {
    const details: Record<string, string> = {};
    for (const i of err.issues) details[String(i.path[0] ?? "_")] ??= i.message;
    return apiError("validation", 422, { details });
  }
  if (err instanceof Error && err.message in DOMAIN_MESSAGES) return apiError(err.message, DOMAIN_MESSAGES[err.message]!);
  return apiError("internal_error", 500);
}

/**
 * Enveloppe une route : identifiant de requête (en-tête `x-request-id`, repris
 * dans les journaux), conversion des erreurs connues en réponses propres,
 * masquage des erreurs internes.
 */
export function route<C>(handler: (req: NextRequest, ctx: C) => Promise<Response>) {
  return async (req: NextRequest, ctx: C): Promise<Response> => {
    const requestId = req.headers.get("x-request-id")?.slice(0, 64) || randomUUID();
    let res: Response;
    try {
      res = await handler(req, ctx);
    } catch (err) {
      if (!(err instanceof HttpError || err instanceof AuthError || err instanceof StudioError || err instanceof BillingError || err instanceof AdminError || err instanceof AccountError || err instanceof RunError || err instanceof UnsafeUrlError || err instanceof ZodError || err instanceof DeviceError || err instanceof UploadError || err instanceof PackageError)) {
        console.error(JSON.stringify({ level: "error", requestId, method: req.method, path: req.nextUrl.pathname, error: err instanceof Error ? err.message : String(err) }));
      }
      res = toResponse(err);
    }
    try {
      res.headers.set("x-request-id", requestId);
    } catch {
      /* en-têtes immuables (redirection) */
    }
    return res;
  };
}

type Ctx = { params: Promise<Record<string, string>> };

interface HandlerArgs {
  req: NextRequest;
  user: SessionUser;
  params: Record<string, string>;
  body: unknown;
  /** Présent si l'appel est authentifié par clé API (CLI, intégrations). */
  apiKeyId?: string;
  /** Session confirmée par une signature du wallet il y a moins de 15 minutes (jamais vrai par clé API). */
  elevated: boolean;
}

/**
 * Action sensible décidée selon le contenu de la requête (ex. changement du wallet de réception) :
 * session navigateur confirmée par une signature récente du wallet, jamais une clé API.
 */
export function requireElevated(a: HandlerArgs) {
  if (a.apiKeyId) throw new HttpError(403, "api_key_not_allowed");
  if (!a.elevated) throw new HttpError(401, "reauth_required");
}

/**
 * Route authentifiée : par session (cookie, avec protection CSRF sur les
 * écritures) ou, si `apiKeyScope` est indiqué, par clé API
 * (`Authorization: Bearer aim_…`) portant ce périmètre — c'est ce
 * qu'utilise l'outil en ligne de commande. Les routes d'administration ne
 * déclarent jamais de périmètre : elles restent réservées aux sessions.
 */
export function authed(
  opts: {
    permission?: Permission;
    write?: boolean;
    apiKeyScope?: ApiScope | "any";
    /** Action sensible : session confirmée par une signature du wallet de moins de 15 minutes, jamais par clé API. */
    elevated?: boolean;
  } | null,
  fn: (a: HandlerArgs) => Promise<unknown>,
) {
  return route<Ctx>(async (req, ctx) => {
    const write = opts?.write ?? req.method !== "GET";
    const authorization = req.headers.get("authorization");
    let user: SessionUser | null;
    let apiKeyId: string | undefined;
    let elevated = false;
    if (authorization) {
      if (!opts?.apiKeyScope || opts.elevated) return apiError("api_key_not_allowed", 403);
      const key = await authenticateApiKey(authorization);
      if (!key) return apiError("unauthorized", 401);
      if (opts.apiKeyScope !== "any" && !key.scopes.includes(opts.apiKeyScope)) return apiError("scope_missing", 403, { details: { scope: opts.apiKeyScope } });
      const limit = await rateLimit(`api:${key.apiKeyId}`, Math.max(key.perMinute, 60), 60_000);
      if (!limit.allowed) return apiError("rate_limited", 429, { retryAfter: limit.retryAfter });
      user = key.user;
      apiKeyId = key.apiKeyId;
    } else {
      // Session navigateur : toute écriture doit venir de notre propre origine.
      if (write) assertSameOrigin(req);
      const current = await getCurrentSession();
      user = current?.user ?? null;
      elevated = current?.session.elevated ?? false;
    }
    if (!user) return apiError("unauthorized", 401);
    if (opts?.permission && !hasPermission(user.roles, opts.permission)) return apiError("forbidden", 403);
    if (opts?.elevated && !elevated) return apiError("reauth_required", 401);
    const params = (await ctx.params) ?? {};
    const body = write && req.headers.get("content-type")?.includes("application/json") ? await readJson(req) : undefined;
    const result = await fn({ req, user, params, body, apiKeyId, elevated });
    return result instanceof Response ? result : ok(result);
  });
}

/**
 * Adresse IP tronquée du client (IPv4 : trois premiers octets ; IPv6 : trois premiers groupes),
 * affichée à l'utilisateur pour repérer une demande qui ne vient pas de chez lui. Jamais l'IP complète.
 */
export function clientIpPrefix(req: NextRequest): string | null {
  const ip = req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || req.headers.get("x-real-ip") || "";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return `${ip.split(".").slice(0, 3).join(".")}.x`;
  if (ip.includes(":")) return `${ip.split(":").slice(0, 3).join(":")}::x`;
  return null;
}

/** Acteur d'un appel d'exécution : clé API (périmètre « run ») ou session navigateur. */
export async function apiActor(req: NextRequest) {
  const header = req.headers.get("authorization");
  if (header) {
    const key = await authenticateApiKey(header);
    if (!key || !key.scopes.includes("run")) return null;
    return { userId: key.userId, apiKeyId: key.apiKeyId, perMinute: key.perMinute, via: "api_key" as const };
  }
  const user = await getCurrentUser();
  if (!user) return null;
  return { userId: user.id, apiKeyId: undefined, perMinute: undefined, via: "session" as const };
}
