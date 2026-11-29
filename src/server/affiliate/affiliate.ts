import { db } from "../db";
import { accounts, post } from "../billing/ledger";
import { generateToken } from "../crypto/tokens";

/**
 * Programme d'affiliation. Protections anti-fraude :
 *  - pas d'auto-parrainage (même compte) ni de parrainage du vendeur par lui-même ;
 *  - le parrainage ne s'attache qu'à un compte NOUVEAU, au moment de l'inscription ;
 *  - les commissions restent « en attente » pendant la fenêtre de remboursement,
 *    et sont annulées si la commande est remboursée ;
 *  - un compte ne peut être parrainé qu'une fois.
 */

export const REF_COOKIE = "aim_ref";

export async function getOrCreateReferralCode(userId: string) {
  const existing = await db.referralCode.findUnique({ where: { userId } });
  if (existing) return existing;
  for (let i = 0; i < 5; i++) {
    const code = generateToken(6).replace(/[-_]/g, "").slice(0, 8).toUpperCase();
    if (code.length < 6) continue;
    try {
      return await db.referralCode.create({ data: { userId, code } });
    } catch {
      /* collision improbable : nouvel essai */
    }
  }
  throw new Error("referral_code_generation_failed");
}

export async function recordClick(code: string): Promise<boolean> {
  const { count } = await db.referralCode.updateMany({ where: { code: code.toUpperCase() }, data: { clicks: { increment: 1 } } });
  return count === 1;
}

/** Appelé à l'inscription : rattache le nouveau compte à son parrain. */
export async function attachReferral(newUserId: string, code: string | null | undefined) {
  if (!code) return null;
  const ref = await db.referralCode.findUnique({ where: { code: code.toUpperCase() } });
  if (!ref || ref.userId === newUserId) return null;
  const user = await db.user.findUniqueOrThrow({ where: { id: newUserId } });
  if (Date.now() - user.createdAt.getTime() > 10 * 60_000) return null;
  try {
    return await db.referral.create({ data: { referrerId: ref.userId, referredUserId: newUserId } });
  } catch {
    return null;
  }
}

/** Tâche périodique : rend disponibles les commissions dont la fenêtre de remboursement est passée. */
export async function releaseCommissions(now = new Date()): Promise<number> {
  const due = await db.affiliateCommission.findMany({
    where: { status: "PENDING", availableAt: { lte: now }, order: { status: "PAID" } },
    take: 500,
  });
  for (const c of due) {
    await db.affiliateCommission.updateMany({ where: { id: c.id, status: "PENDING" }, data: { status: "AVAILABLE" } });
  }
  return due.length;
}

/** Versement d'une commission disponible (effectué par l'admin ; écriture au registre). */
export async function markCommissionPaid(commissionId: string, method: string, reference: string) {
  return db.$transaction(async (tx) => {
    const c = await tx.affiliateCommission.findUnique({ where: { id: commissionId } });
    if (!c || c.status !== "AVAILABLE") throw new Error("commission_not_available");
    await post(tx, {
      idempotencyKey: `affiliate-payout:${c.id}`,
      kind: "AFFILIATE_PAYOUT",
      orderId: c.orderId,
      description: `Versement de commission d'affiliation (${reference})`,
      lines: [
        { account: accounts.affiliatePayable(c.referrerId, c.currency), direction: "DEBIT", amount: c.amount },
        { account: accounts.payoutsSent(method, c.currency), direction: "CREDIT", amount: c.amount },
      ],
    });
    return tx.affiliateCommission.update({ where: { id: c.id }, data: { status: "PAID" } });
  });
}

export async function affiliateSummary(userId: string) {
  const [code, referrals, commissions] = await Promise.all([
    getOrCreateReferralCode(userId),
    db.referral.count({ where: { referrerId: userId } }),
    db.affiliateCommission.findMany({ where: { referrerId: userId }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
  const totals: Record<string, Record<string, bigint>> = {};
  for (const c of commissions) {
    totals[c.currency] ??= { PENDING: 0n, AVAILABLE: 0n, PAID: 0n, REVERSED: 0n };
    totals[c.currency]![c.status] = (totals[c.currency]![c.status] ?? 0n) + c.amount;
  }
  const conversions = new Set(commissions.filter((c) => c.status !== "REVERSED").map((c) => c.orderId)).size;
  return { code, referrals, conversions, commissions, totals };
}
