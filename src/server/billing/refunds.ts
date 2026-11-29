import { db } from "../db";
import { audit } from "../audit";
import { emitEvent } from "../developers/events";
import { reverse } from "./ledger";
import { BillingError } from "./orders";

/**
 * Remboursement intégral d'une commande payée.
 *  Paiements Solana : les fonds ne peuvent pas être repris automatiquement ; l'admin
 *    renvoie le paiement depuis les wallets puis fournit la signature de la
 *    transaction de remboursement (`externalReference`).
 * Effets : droits révoqués, écritures contre-passées, affiliation annulée.
 */
export async function refundOrder(
  orderId: string,
  actorId: string,
  opts: { reason: string; externalReference?: string; skipProvider?: boolean },
) {
  const order = await db.order.findUnique({ where: { id: orderId } });
  if (!order) throw new BillingError("order_not_found", 404);
  if (order.status === "REFUNDED") return order;
  if (order.status !== "PAID") throw new BillingError("order_not_refundable", 409);

  if (!opts.skipProvider && order.total > 0n && order.provider === "SOLANA" && !opts.externalReference) {
    throw new BillingError("solana_refund_requires_signature");
  }
  const providerRefundRef = opts.externalReference;

  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
    const fresh = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { creator: true } });
    if (fresh.status === "REFUNDED") return fresh;

    await reverse(tx, `sale:${orderId}`, `refund:${orderId}`, "REFUND", `Remboursement : ${opts.reason}`);
    await reverse(tx, `settle:${orderId}`, `refund-settle:${orderId}`, "REFUND", "Annulation du règlement on-chain");

    const now = new Date();
    await tx.entitlement.updateMany({ where: { orderId, revokedAt: null }, data: { revokedAt: now } });
    if (fresh.subscriptionId && !fresh.isRenewal) {
      await tx.subscription.update({ where: { id: fresh.subscriptionId }, data: { status: "CANCELED", canceledAt: now, currentPeriodEnd: now } });
      await tx.entitlement.updateMany({ where: { subscriptionId: fresh.subscriptionId, revokedAt: null }, data: { revokedAt: now } });
    }
    await tx.affiliateCommission.updateMany({
      where: { orderId, status: { in: ["PENDING", "AVAILABLE"] } },
      data: { status: "REVERSED" },
    });
    await tx.product.update({ where: { id: fresh.productId }, data: { salesCount: { decrement: fresh.kind === "FREE" ? 0 : 1 } } });
    const updated = await tx.order.update({ where: { id: orderId }, data: { status: "REFUNDED", refundedAt: now } });
    await audit({
      action: "billing.refund",
      actorId,
      targetType: "order",
      targetId: orderId,
      metadata: { reason: opts.reason, providerRefundRef: providerRefundRef ?? null },
    }, tx);
    await emitEvent(tx, fresh.creator.userId, "order.refunded", { orderId, reason: opts.reason });
    return updated;
  });
}
