import { db } from "../db";
import { audit } from "../audit";
import { brand } from "@/config/brand";
import { revokeAllSessions } from "../auth/sessions";

export class AccountError extends Error {
  constructor(public readonly code: string, public readonly status = 422) {
    super(code);
  }
}

/* ─── Sessions ─────────────────────────────────────────────────────── */

export async function listSessions(userId: string) {
  return db.session.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() }, mfaPending: false },
    select: { id: true, userAgent: true, createdAt: true, lastSeenAt: true, tokenHash: true },
    orderBy: { lastSeenAt: "desc" },
  });
}

export async function revokeSessionById(userId: string, sessionId: string) {
  const { count } = await db.session.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
  return count === 1;
}

/* ─── RGPD : export et suppression ─────────────────────────────────── */

const replacer = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

/** Export de toutes les données personnelles (droit d'accès et de portabilité). */
export async function exportUserData(userId: string) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    include: {
      roles: true, creator: true, reviews: true, favorites: true, views: true, orders: true, invoices: true,
      subscriptions: true, entitlements: true, wallets: true, referralCode: true, referrals: true,
      apiKeys: { select: { id: true, name: true, prefix: true, createdAt: true, revokedAt: true, lastUsedAt: true } },
      webhooks: { select: { id: true, url: true, events: true, createdAt: true } },
    },
  });
  const usage = await db.usageEvent.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 10_000 });
  const { passwordHash, totpSecretEncrypted, recoveryCodeHashes, ...safeUser } = user;
  void passwordHash; void totpSecretEncrypted; void recoveryCodeHashes;
  await audit({ action: "account.data_exported", actorId: userId, targetType: "user", targetId: userId });
  return JSON.stringify({ exportedAt: new Date().toISOString(), platform: brand.name, user: safeUser, usage }, replacer, 2);
}

/** Phrase à recopier pour confirmer la suppression (protection contre le clic accidentel). */
export const DELETE_CONFIRMATION = { fr: "SUPPRIMER", en: "DELETE" } as const;

/**
 * Suppression du compte (droit à l'effacement). Les données personnelles et
 * les wallets liés sont effacés ; les pièces comptables (commandes, factures,
 * registre) sont conservées anonymisées, au titre des obligations légales.
 */
export async function deleteAccount(userId: string, confirmation: string) {
  if (confirmation !== DELETE_CONFIRMATION.fr && confirmation !== DELETE_CONFIRMATION.en) throw new AccountError("confirmation_invalid");
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, include: { creator: true } });
  if (user.creator) {
    const owed = await db.ledgerAccount.findMany({ where: { ownerType: "creator", ownerId: user.creator.id, balance: { gt: 0n } } });
    if (owed.length) throw new AccountError("withdraw_balance_first", 409);
  }
  await db.$transaction(async (tx) => {
    const now = new Date();
    if (user.creator) await tx.product.updateMany({ where: { creatorId: user.creator.id }, data: { status: "UNPUBLISHED" } });
    await tx.subscription.updateMany({ where: { userId, status: { in: ["ACTIVE", "TRIALING", "PAST_DUE"] } }, data: { status: "CANCELED", canceledAt: now, cancelAtPeriodEnd: true } });
    await tx.favorite.deleteMany({ where: { userId } });
    await tx.viewHistory.deleteMany({ where: { userId } });
    await tx.walletLink.deleteMany({ where: { userId } });
    await tx.oAuthAccount.deleteMany({ where: { userId } });
    await tx.apiKey.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
    await tx.webhookEndpoint.deleteMany({ where: { userId } });
    await tx.authToken.deleteMany({ where: { userId } });
    await tx.review.updateMany({ where: { userId }, data: { hidden: true } });
    await tx.user.update({
      where: { id: userId },
      data: {
        status: "DELETED", deletedAt: now, email: null, emailVerifiedAt: null, displayName: "Compte supprimé",
        passwordHash: null, totpSecretEncrypted: null, totpEnabledAt: null, recoveryCodeHashes: [], stripeCustomerId: null,
      },
    });
    await audit({ action: "account.deleted", actorId: userId, targetType: "user", targetId: userId }, tx);
  });
  await revokeAllSessions(userId);
}
