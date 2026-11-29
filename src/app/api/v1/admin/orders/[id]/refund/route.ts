import { z } from "zod";
import { authed } from "@/server/http";
import { refundOrder } from "@/server/billing/refunds";

/** POST /api/v1/admin/orders/:id/refund — { reason, externalReference? } */
export const POST = authed({ permission: "admin.settings.write", elevated: true }, async ({ user, params, body }) => {
  const b = z.object({ reason: z.string().min(3).max(500), externalReference: z.string().max(200).optional() }).parse(body);
  return refundOrder(params.id!, user.id, b);
});
