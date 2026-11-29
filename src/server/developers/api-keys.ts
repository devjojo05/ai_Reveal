import { z } from "zod";
import { db } from "../db";
import { audit } from "../audit";
import { encryptSecret } from "../crypto/secrets";
import { generateToken, hashToken } from "../crypto/tokens";
import { assertPublicUrl } from "../ai/url-guard";
import { WEBHOOK_EVENTS } from "./events";

/**
 * Clés API des développeurs. La clé complète n'est montrée qu'une fois, à la
 * création ; seul son hash est stocké. Format : aim_<43 caractères>.
 */
export const API_KEY_PREFIX = "aim_";
const MAX_KEYS = 20;

/** Périmètres d'une clé. Aucune clé ne donne accès à l'administration. */
/** run : utiliser les IA ; studio : publier ; library : bibliothèque de l'app de bureau (appareils, licences, téléchargements). */
export const API_SCOPES = ["run", "studio", "library"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

const createSchema = z.object({
  name: z.string().trim().min(1).max(60),
  rateLimitPerMin: z.number().int().min(1).max(600).default(60),
  scopes: z.array(z.enum(API_SCOPES)).min(1).default(["run"]),
});

export async function createApiKey(userId: string, raw: unknown, opts: { notify?: boolean } = {}) {
  const { name, rateLimitPerMin, scopes } = createSchema.parse(raw);
  const active = await db.apiKey.count({ where: { userId, revokedAt: null } });
  if (active >= MAX_KEYS) throw new Error("too_many_keys");
  const key = `${API_KEY_PREFIX}${generateToken()}`;
  const record = await db.apiKey.create({
    data: { userId, name, rateLimitPerMin, scopes: [...new Set(scopes)], prefix: key.slice(0, 10), keyHash: hashToken(key) },
  });
  await audit({ action: "developer.api_key_created", actorId: userId, targetType: "api_key", targetId: record.id, metadata: { scopes: record.scopes } });
  if (opts.notify !== false) {
    const { notifySecurity } = await import("../security-notify");
    await notifySecurity(userId, "api_key_created", `${name} (${record.scopes.join(", ")})`);
  }
  return { key, record: publicKey(record) };
}

export async function revokeApiKey(userId: string, keyId: string) {
  const { count } = await db.apiKey.updateMany({ where: { id: keyId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (count) await audit({ action: "developer.api_key_revoked", actorId: userId, targetType: "api_key", targetId: keyId });
  return count === 1;
}

export function publicKey(k: { id: string; name: string; prefix: string; scopes: string[]; rateLimitPerMin: number; lastUsedAt: Date | null; revokedAt: Date | null; createdAt: Date }) {
  return { id: k.id, name: k.name, prefix: k.prefix, scopes: k.scopes, rateLimitPerMin: k.rateLimitPerMin, lastUsedAt: k.lastUsedAt, revokedAt: k.revokedAt, createdAt: k.createdAt };
}

export const BEARER_RE = /^Bearer\s+(aim_[A-Za-z0-9_-]{20,80})$/;

/** Authentifie un appel `Authorization: Bearer aim_…`. */
export async function authenticateApiKey(header: string | null) {
  const m = header?.match(BEARER_RE);
  if (!m) return null;
  const key = await db.apiKey.findUnique({
    where: { keyHash: hashToken(m[1]!) },
    include: { user: { include: { roles: true, wallets: { orderBy: { createdAt: "asc" }, take: 1 } } } },
  });
  if (!key || key.revokedAt || key.user.status !== "ACTIVE") return null;
  if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000) {
    await db.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } });
  }
  const u = key.user;
  return {
    userId: key.userId,
    apiKeyId: key.id,
    perMinute: key.rateLimitPerMin,
    scopes: key.scopes as ApiScope[],
    user: {
      id: u.id,
      email: u.email,
      wallet: u.wallets[0]?.address ?? null,
      displayName: u.displayName,
      locale: u.locale,
      emailVerified: u.emailVerifiedAt !== null,
      roles: u.roles.map((r) => r.role),
    },
  };
}

/* ─── Points de terminaison webhook ────────────────────────────────── */

const webhookSchema = z.object({
  url: z.string().trim().url().max(500),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1),
});

export async function createWebhook(userId: string, raw: unknown) {
  const data = webhookSchema.parse(raw);
  await assertPublicUrl(data.url);
  if ((await db.webhookEndpoint.count({ where: { userId } })) >= 10) throw new Error("too_many_webhooks");
  const secret = `whsec_${generateToken()}`;
  const ep = await db.webhookEndpoint.create({ data: { userId, url: data.url, events: data.events, secretEncrypted: encryptSecret(secret) } });
  await audit({ action: "developer.webhook_created", actorId: userId, targetType: "webhook", targetId: ep.id });
  return { secret, endpoint: { id: ep.id, url: ep.url, events: ep.events, active: ep.active, createdAt: ep.createdAt } };
}

export async function deleteWebhook(userId: string, id: string) {
  const { count } = await db.webhookEndpoint.deleteMany({ where: { id, userId } });
  return count === 1;
}
