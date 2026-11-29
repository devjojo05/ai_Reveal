import { apiError, authed } from "@/server/http";
import { db } from "@/server/db";
import { rateLimit } from "@/server/rate-limit";
import { reconcileOrder } from "@/server/payments/solana";
import { payLinks } from "@/server/payments/pay-link";

/**
 * GET /api/v1/orders/:id — état d'une commande (acheteur uniquement).
 * Commande en attente : le serveur cherche le paiement on-chain par sa clé de référence
 * (paiement par QR ou dans le navigateur) ; l'accès n'est ouvert qu'une fois la transaction finalisée.
 */
export const GET = authed({ apiKeyScope: "library" }, async ({ user, params }) => {
  const find = () => db.order.findUnique({ where: { id: params.id! }, include: { product: { select: { name: true, slug: true } }, plan: { select: { name: true } }, invoice: { select: { id: true, number: true } } } });
  let order = await find();
  if (!order || order.buyerId !== user.id) return apiError("not_found", 404);
  if (order.status === "PENDING" && order.provider === "SOLANA" && order.solanaReference) {
    const limit = await rateLimit(`order-check:${order.id}`, 1, 4000);
    if (limit.allowed) {
      await reconcileOrder(order.id).catch(() => null);
      order = (await find())!;
    }
  }
  return { ...order, pay: order.status === "PENDING" && order.provider === "SOLANA" ? payLinks(order.id) : null };
});
