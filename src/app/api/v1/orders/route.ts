import { z } from "zod";
import { authed } from "@/server/http";
import { BillingError, createOrder } from "@/server/billing/orders";
import { prepareSolanaPayment, solanaConfigured } from "@/server/payments/solana";
import { payLinks } from "@/server/payments/pay-link";

const schema = z.object({
  planId: z.string().min(1),
  quantity: z.number().int().positive().optional(),
  discountCode: z.string().max(40).nullable().optional(),
  provider: z.enum(["FREE", "SOLANA"]).default("SOLANA"),
  renewSubscriptionId: z.string().optional(),
});

export const POST = authed({ apiKeyScope: "library" }, async ({ user, body }) => {
  const input = schema.parse(body);
  if (input.provider === "SOLANA" && !solanaConfigured()) throw new BillingError("solana_not_configured", 503);
  const order = await createOrder(user.id, input);
  if (order.status === "PAID") return { order };
  return { order, solana: await prepareSolanaPayment(order.id, user.id), pay: payLinks(order.id) };
});
