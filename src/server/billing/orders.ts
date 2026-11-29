import { Prisma, type Order, type PaymentProvider, type Plan } from "@prisma/client";
import { db } from "../db";
import { audit } from "../audit";
import { getSetting } from "../settings";
import { emitEvent } from "../developers/events";
import { computeSplit, isCurrency } from "@/lib/money";
import { addDays, addInterval, isCrypto, priceOrder, PricingError } from "@/lib/pricing";
import { accounts, post, type Tx } from "./ledger";
import { issueInvoice } from "./invoices";

export class BillingError extends Error {
  constructor(public readonly code: string, public readonly status = 422) {
    super(code);
  }
}

/** Paiements uniquement en crypto (Solana) ; une commande non payée expire après 30 min. */
const ORDER_TTL = { SOLANA: 30 * 60_000, FREE: 0 } as const;

/* ─── Création de commande ─────────────────────────────────────────── */

export interface CreateOrderInput {
  planId: string;
  quantity?: number;
  discountCode?: string | null;
  provider: PaymentProvider;
  /** Renouvellement manuel (prépayé) d'un abonnement existant. */
  renewSubscriptionId?: string;
}

async function findDiscount(client: Tx, creatorId: string, productId: string, code: string | null | undefined) {
  if (!code) return null;
  const now = new Date();
  const d = await client.discountCode.findUnique({ where: { creatorId_code: { creatorId, code: code.trim().toUpperCase() } } });
  if (
    !d || !d.active ||
    (d.productId && d.productId !== productId) ||
    (d.startsAt && d.startsAt > now) ||
    (d.endsAt && d.endsAt < now) ||
    (d.maxRedemptions != null && d.redemptions >= d.maxRedemptions)
  ) {
    throw new BillingError("discount_invalid");
  }
  return d;
}

/** Promotion automatique de la boutique (la plus avantageuse s'applique seule). */
async function findAutoPromotion(client: Tx, plan: Plan & { product: { creatorId: string; id: string } }, quantity: number) {
  const now = new Date();
  const promos = await client.discountCode.findMany({
    where: {
      creatorId: plan.product.creatorId,
      autoApply: true,
      active: true,
      OR: [{ productId: null }, { productId: plan.product.id }],
      AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gte: now } }] }],
    },
  });
  let best: (typeof promos)[number] | null = null;
  let bestOff = 0n;
  for (const p of promos) {
    if (p.maxRedemptions != null && p.redemptions >= p.maxRedemptions) continue;
    try {
      const off = priceOrder(plan, quantity, p).discount;
      if (off > bestOff) [best, bestOff] = [p, off];
    } catch {
      /* promotion inapplicable à cette devise */
    }
  }
  return best;
}

export async function createOrder(buyerId: string, input: CreateOrderInput): Promise<Order> {
  const plan = await db.plan.findUnique({
    where: { id: input.planId },
    include: { product: { include: { creator: true } } },
  });
  if (!plan || !plan.active) throw new BillingError("plan_unavailable", 404);
  if (plan.product.status !== "PUBLISHED") throw new BillingError("product_unavailable", 404);
  const buyer = await db.user.findUniqueOrThrow({ where: { id: buyerId }, include: { referredBy: true } });
  if (buyer.status !== "ACTIVE") throw new BillingError("account_inactive", 403);

  const quantity = input.quantity ?? (plan.kind === "USAGE" ? plan.minQuantity : 1);
  const code = input.discountCode ? await findDiscount(db, plan.product.creatorId, plan.productId, input.discountCode) : null;
  const discount = code ?? (await findAutoPromotion(db, plan, quantity));
  let price;
  try {
    price = priceOrder(plan, quantity, discount);
  } catch (e) {
    if (e instanceof PricingError) throw new BillingError(e.code);
    throw e;
  }

  let provider = input.provider;
  if (price.total === 0n) provider = "FREE";
  if (provider === "FREE" && price.total !== 0n) throw new BillingError("payment_required");
  if (provider !== "FREE" && provider !== "SOLANA") throw new BillingError("payment_method_unavailable");
  if (provider === "SOLANA") {
    if (!isCrypto(plan.currency)) throw new BillingError("currency_not_supported_by_provider");
    if (!plan.product.creator.payoutWallet) throw new BillingError("creator_wallet_missing");
  }
  if (!isCurrency(plan.currency)) throw new BillingError("currency_invalid");

  if (input.renewSubscriptionId) {
    const sub = await db.subscription.findUnique({ where: { id: input.renewSubscriptionId } });
    if (!sub || sub.userId !== buyerId || sub.planId !== plan.id) throw new BillingError("subscription_invalid", 404);
    if (sub.providerRef) throw new BillingError("subscription_auto_renews");
  }

  if (plan.kind === "FREE") {
    const existing = await db.entitlement.findFirst({
      where: { userId: buyerId, productId: plan.productId, source: "FREE", revokedAt: null },
    });
    if (existing) throw new BillingError("already_owned", 409);
  }

  // Affiliation : uniquement si le parrain n'est ni l'acheteur ni le vendeur.
  const referrerId =
    buyer.referredBy && buyer.referredBy.referrerId !== buyerId && buyer.referredBy.referrerId !== plan.product.creator.userId
      ? buyer.referredBy.referrerId
      : null;

  const order = await db.order.create({
    data: {
      buyerId,
      productId: plan.productId,
      planId: plan.id,
      creatorId: plan.product.creatorId,
      subscriptionId: input.renewSubscriptionId,
      kind: plan.kind,
      currency: plan.currency,
      quantity,
      subtotal: price.subtotal,
      discount: price.discount,
      total: price.total,
      discountCodeId: discount?.id,
      referrerId,
      provider,
      commissionBps: await getSetting("commission.standard_bps"),
      isRenewal: Boolean(input.renewSubscriptionId),
      expiresAt: provider === "FREE" ? null : new Date(Date.now() + ORDER_TTL.SOLANA),
    },
  });

  if (provider === "FREE") {
    await fulfillOrder(order.id, { providerRef: null });
    return db.order.findUniqueOrThrow({ where: { id: order.id } });
  }
  return order;
}

/* ─── Encaissement (idempotent) ────────────────────────────────────── */

export interface PaymentConfirmation {
  providerRef: string | null;
  paymentFee?: bigint;
  networkFee?: bigint;
  paidAt?: Date;
  /** Abonnement prolongé par un prestataire externe (non utilisé : paiements Solana prépayés). */
  subscriptionRef?: string;
  periodEnd?: Date;
}

/**
 * Valide le paiement d'une commande et en tire toutes les conséquences dans
 * UNE transaction : statut, registre, droits, compteurs, facture, affiliation.
 * Rejouer l'appel (webhook dupliqué, double vérification) ne change rien.
 */
export async function fulfillOrder(orderId: string, payment: PaymentConfirmation) {
  const result = await db.$transaction(
    async (tx) => {
      // Verrou de ligne : deux confirmations simultanées sont sérialisées.
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const order = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        include: { plan: true, creator: true, product: true },
      });
      if (order.status === "PAID" || order.status === "REFUNDED") return { order, alreadyFulfilled: true };
      if (order.status !== "PENDING" && order.status !== "EXPIRED") throw new BillingError("order_not_payable", 409);

      const paidAt = payment.paidAt ?? new Date();
      const paymentFee = payment.paymentFee ?? 0n;
      const networkFee = payment.networkFee ?? 0n;
      const holdDays = await getSetting("affiliate.hold_days");
      const platformAffBps = order.referrerId
        ? Math.min(await getSetting("affiliate.platform_bps"), order.commissionBps)
        : 0;
      const creatorAffBps = order.referrerId && order.creator.affiliateEnabled ? order.creator.affiliateBps : 0;

      let split = computeSplit({
        gross: order.total,
        commissionBps: order.commissionBps,
        paymentFee,
        networkFee,
        affiliateBps: platformAffBps,
        creatorAffiliateBps: creatorAffBps,
      });

      await tx.order.update({
        where: { id: order.id },
        data: {
          status: "PAID",
          paidAt,
          providerRef: payment.providerRef ?? order.providerRef,
          paymentFee,
          networkFee,
        },
      });

      /* Registre : vente */
      const cur = order.currency;
      const clearingProvider = order.provider === "FREE" ? "free" : order.provider;
      if (split.gross > 0n) {
        await post(tx, {
          idempotencyKey: `sale:${order.id}`,
          kind: "SALE",
          orderId: order.id,
          description: `Vente ${order.product.name} (${order.plan.name})`,
          metadata: { split: Object.fromEntries(Object.entries(split).map(([k, v]) => [k, v.toString()])) },
          lines: [
            { account: accounts.clearing(clearingProvider, cur), direction: "DEBIT", amount: split.gross - split.paymentFee - split.networkFee },
            { account: accounts.paymentFees(cur), direction: "DEBIT", amount: split.paymentFee + split.networkFee },
            { account: accounts.creatorPayable(order.creatorId, cur), direction: "CREDIT", amount: split.creatorNet },
            { account: accounts.platformCommission(cur), direction: "CREDIT", amount: split.platformNet },
            { account: accounts.feeRecovery(cur), direction: "CREDIT", amount: split.paymentFee + split.networkFee },
            ...(order.referrerId
              ? [{
                  account: accounts.affiliatePayable(order.referrerId, cur),
                  direction: "CREDIT" as const,
                  amount: split.affiliateCommission + split.creatorAffiliateCommission,
                }]
              : []),
          ],
        });
        // Solana : la part créateur est versée directement on-chain par l'acheteur.
        if (order.provider === "SOLANA" && split.creatorNet > 0n) {
          await post(tx, {
            idempotencyKey: `settle:${order.id}`,
            kind: "PAYOUT",
            orderId: order.id,
            description: "Part créateur réglée directement on-chain",
            lines: [
              { account: accounts.creatorPayable(order.creatorId, cur), direction: "DEBIT", amount: split.creatorNet },
              { account: accounts.clearing(clearingProvider, cur), direction: "CREDIT", amount: split.creatorNet },
            ],
          });
        }
      } else {
        split = { ...split };
      }

      /* Affiliation (en attente pendant la fenêtre de remboursement) */
      if (order.referrerId) {
        for (const [program, amount] of [["PLATFORM", split.affiliateCommission], ["CREATOR", split.creatorAffiliateCommission]] as const) {
          if (amount > 0n) {
            await tx.affiliateCommission.create({
              data: { referrerId: order.referrerId, orderId: order.id, program, amount, currency: cur, availableAt: addDays(paidAt, holdDays) },
            });
          }
        }
      }

      /* Droits d'accès */
      const firstAccess = (await tx.entitlement.count({ where: { userId: order.buyerId, productId: order.productId } })) === 0;
      await grantAccess(tx, order, order.plan, paidAt, payment);

      /* Compteurs, réduction, facture */
      await tx.product.update({
        where: { id: order.productId },
        data: {
          ...(order.kind !== "FREE" ? { salesCount: { increment: 1 } } : {}),
          ...(firstAccess ? { usersCount: { increment: 1 } } : {}),
        },
      });
      if (order.discountCodeId) {
        await tx.discountCode.update({ where: { id: order.discountCodeId }, data: { redemptions: { increment: 1 } } });
      }
      if (order.total > 0n) await issueInvoice(tx, order.id);
      await audit({ action: "billing.order_paid", actorId: order.buyerId, targetType: "order", targetId: order.id }, tx);
      await emitEvent(tx, order.creator.userId, "order.paid", {
        orderId: order.id, productId: order.productId, planId: order.planId,
        total: order.total.toString(), currency: cur, creatorNet: split.creatorNet.toString(),
      });
      return { order: await tx.order.findUniqueOrThrow({ where: { id: order.id } }), alreadyFulfilled: false };
    },
    { timeout: 20_000 },
  );
  return result;
}

const monthLater = (d: Date) => addInterval(d, "MONTH");

async function grantAccess(tx: Tx, order: Order, plan: Plan, paidAt: Date, payment: PaymentConfirmation) {
  const base = { userId: order.buyerId, productId: order.productId, planId: plan.id, seats: plan.seats };

  if (plan.kind === "FREE") {
    await tx.entitlement.create({
      data: { ...base, source: "FREE", orderId: order.id, quotaLimit: plan.requestQuota ?? 0, periodStart: paidAt, periodEnd: monthLater(paidAt), credits: plan.includedUnits },
    });
    return;
  }

  if (plan.kind === "USAGE") {
    const units = BigInt(order.quantity) + plan.includedUnits;
    const existing = await tx.entitlement.findFirst({
      where: { userId: order.buyerId, productId: order.productId, planId: plan.id, revokedAt: null },
    });
    if (existing) await tx.entitlement.update({ where: { id: existing.id }, data: { credits: { increment: units } } });
    else await tx.entitlement.create({ data: { ...base, source: "PURCHASE", orderId: order.id, credits: units } });
    return;
  }

  if (plan.kind === "ONE_TIME") {
    await tx.entitlement.create({
      data: {
        ...base,
        source: "PURCHASE",
        orderId: order.id,
        endsAt: plan.licenseDays ? addDays(paidAt, plan.licenseDays) : null,
        quotaLimit: plan.requestQuota,
        periodStart: paidAt,
        periodEnd: plan.requestQuota != null ? monthLater(paidAt) : null,
        credits: plan.includedUnits,
      },
    });
    return;
  }

  // Abonnement : création ou prolongation.
  const interval = plan.interval ?? "MONTH";
  let sub = order.subscriptionId ? await tx.subscription.findUnique({ where: { id: order.subscriptionId } }) : null;
  if (!sub && payment.subscriptionRef) sub = await tx.subscription.findUnique({ where: { providerRef: payment.subscriptionRef } });
  if (!sub) {
    // Un essai gratuit en cours pour ce produit est converti en abonnement payant.
    sub = await tx.subscription.findFirst({
      where: { userId: order.buyerId, planId: plan.id, status: "TRIALING", providerRef: null },
    });
  }
  const start = sub && sub.currentPeriodEnd > paidAt && sub.status !== "TRIALING" ? sub.currentPeriodEnd : paidAt;
  const end = payment.periodEnd ?? addInterval(start, interval);

  if (sub) {
    sub = await tx.subscription.update({
      where: { id: sub.id },
      data: {
        status: "ACTIVE",
        currentPeriodStart: start,
        currentPeriodEnd: end,
        providerRef: payment.subscriptionRef ?? sub.providerRef,
        provider: order.provider,
        cancelAtPeriodEnd: false,
        canceledAt: null,
      },
    });
  } else {
    sub = await tx.subscription.create({
      data: {
        userId: order.buyerId, productId: order.productId, planId: plan.id, status: "ACTIVE",
        provider: order.provider, providerRef: payment.subscriptionRef, currentPeriodStart: start, currentPeriodEnd: end,
      },
    });
  }
  await tx.order.update({ where: { id: order.id }, data: { subscriptionId: sub.id } });

  const ent = await tx.entitlement.findFirst({ where: { subscriptionId: sub.id, revokedAt: null } });
  const periodEnd = end < monthLater(start) ? end : monthLater(start);
  if (ent) {
    await tx.entitlement.update({
      where: { id: ent.id },
      data: { endsAt: end, quotaLimit: plan.requestQuota, quotaUsed: 0, periodStart: start, periodEnd, credits: { increment: plan.includedUnits } },
    });
  } else {
    await tx.entitlement.create({
      data: {
        ...base, source: "SUBSCRIPTION", subscriptionId: sub.id, orderId: order.id, startsAt: paidAt, endsAt: end,
        quotaLimit: plan.requestQuota, periodStart: start, periodEnd, credits: plan.includedUnits,
      },
    });
  }
  if (order.isRenewal) {
    await emitEvent(tx, order.buyerId, "subscription.renewed", { subscriptionId: sub.id, currentPeriodEnd: end.toISOString() });
  }
}

/** Marque comme expirées les commandes jamais payées (worker). */
export async function expireStaleOrders(): Promise<number> {
  const { count } = await db.order.updateMany({
    where: { status: "PENDING", expiresAt: { lt: new Date() } },
    data: { status: "EXPIRED" },
  });
  return count;
}

export function serializeOrder(o: Order) {
  return {
    ...o,
    subtotal: o.subtotal.toString(),
    discount: o.discount.toString(),
    total: o.total.toString(),
    paymentFee: o.paymentFee.toString(),
    networkFee: o.networkFee.toString(),
  } satisfies Record<string, unknown> as unknown as Prisma.JsonObject;
}
