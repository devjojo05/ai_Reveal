import type { Role } from "@prisma/client";
import { db } from "../db";
import { generateToken, hashToken } from "../crypto/tokens";

/**
 * En production, préfixe __Host- : cookie uniquement en https, sans domaine, pour tout le site —
 * un sous-domaine ou un réseau intermédiaire ne peut ni le poser ni l'écraser.
 */
export const SESSION_COOKIE = process.env.NODE_ENV === "production" ? "__Host-aim_session" : "aim_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * Actions sensibles (administration, nouvelle clé API, liaison d'un wallet, wallet de réception,
 * suppression du compte…) : permises seulement dans les 15 minutes qui suivent une signature du
 * wallet. Une session volée ne suffit donc pas à prendre le contrôle durable d'un compte.
 */
export const ELEVATION_MS = 15 * 60 * 1000;
const TOUCH_INTERVAL_MS = 60 * 60 * 1000;

export interface SessionUser {
  id: string;
  email: string | null;
  wallet: string | null;
  displayName: string;
  locale: string;
  emailVerified: boolean;
  roles: Role[];
}

export async function createSession(userId: string, userAgent?: string | null, mfaPending = false) {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.session.create({
    data: { tokenHash: hashToken(token), userId, expiresAt, mfaPending, userAgent: userAgent?.slice(0, 300) ?? null, elevatedUntil: new Date(Date.now() + ELEVATION_MS) },
  });
  return { token, expiresAt };
}

export interface SessionInfo {
  id: string;
  /** true tant que la dernière signature du wallet date de moins de 15 minutes. */
  elevated: boolean;
}

/**
 * Retourne l'utilisateur de la session, ou null si la session est invalide,
 * expirée, révoquée, ou si le compte est suspendu.
 */
export async function validateSessionToken(token: string | undefined | null): Promise<SessionUser | null> {
  return (await validateSession(token))?.user ?? null;
}

export async function validateSession(token: string | undefined | null): Promise<{ user: SessionUser; session: SessionInfo } | null> {
  if (!token || token.length > 200) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { include: { roles: true, wallets: { orderBy: { createdAt: "asc" }, take: 1 } } } },
  });
  // Une session dont le second facteur n'est pas validé ne donne accès à rien.
  if (!session || session.revokedAt || session.mfaPending || session.expiresAt <= new Date()) return null;
  const { user } = session;
  if (user.status !== "ACTIVE") return null;

  if (Date.now() - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    await db.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
  }
  return {
    user: {
      id: user.id,
      email: user.email,
      wallet: user.wallets[0]?.address ?? null,
      displayName: user.displayName,
      locale: user.locale,
      emailVerified: user.emailVerifiedAt !== null,
      roles: user.roles.map((r) => r.role),
    },
    session: { id: session.id, elevated: Boolean(session.elevatedUntil && session.elevatedUntil > new Date()) },
  };
}

export async function revokeSession(token: string): Promise<void> {
  await db.session.updateMany({
    where: { tokenHash: hashToken(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllSessions(userId: string): Promise<number> {
  const { count } = await db.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return count;
}
