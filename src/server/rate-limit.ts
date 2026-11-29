import { db } from "./db";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** Secondes avant la réinitialisation de la fenêtre. */
  retryAfter: number;
}

/**
 * Limitation de débit à fenêtre fixe, atomique, stockée dans PostgreSQL
 * (partagée entre toutes les instances). Une implémentation Redis pourra
 * remplacer celle-ci sans changer la signature.
 */
export async function rateLimit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
  const rows = await db.$queryRaw<{ count: number; expiresAt: Date }[]>`
    INSERT INTO "RateLimitBucket" ("key", "count", "windowStart", "expiresAt")
    VALUES (${key}, 1, now(), now() + (${windowMs}::int * interval '1 millisecond'))
    ON CONFLICT ("key") DO UPDATE SET
      "count"       = CASE WHEN "RateLimitBucket"."expiresAt" <= now() THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimitBucket"."expiresAt" <= now() THEN now() ELSE "RateLimitBucket"."windowStart" END,
      "expiresAt"   = CASE WHEN "RateLimitBucket"."expiresAt" <= now() THEN EXCLUDED."expiresAt" ELSE "RateLimitBucket"."expiresAt" END
    RETURNING "count", "expiresAt"`;
  const row = rows[0];
  if (!row) throw new Error("rateLimit: aucune ligne retournée");
  const retryAfter = Math.max(0, Math.ceil((row.expiresAt.getTime() - Date.now()) / 1000));
  return { allowed: row.count <= limit, remaining: Math.max(0, limit - row.count), retryAfter };
}

/** Purge des compteurs expirés (à appeler périodiquement par le worker). */
export async function purgeExpiredRateLimits(): Promise<number> {
  const { count } = await db.rateLimitBucket.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  return count;
}
