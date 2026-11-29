import { z } from "zod";
import { apiError, authed } from "@/server/http";
import { db } from "@/server/db";
import { confirmSolanaPayment } from "@/server/payments/solana";

/** POST /api/v1/orders/:id/solana/confirm — { signature } : vérification on-chain (finalized). */
export const POST = authed(null, async ({ user, params, body }) => {
  const { signature } = z.object({ signature: z.string().min(60).max(100) }).parse(body);
  const order = await db.order.findUnique({ where: { id: params.id! } });
  if (!order || order.buyerId !== user.id) return apiError("not_found", 404);
  return confirmSolanaPayment(order.id, signature);
});
