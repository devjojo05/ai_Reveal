import { z } from "zod";
import { authed } from "@/server/http";
import { markCommissionPaid } from "@/server/affiliate/affiliate";
import { audit } from "@/server/audit";

/** POST /api/v1/admin/affiliate/:id — { method, reference } : commission d'affiliation versée. */
export const POST = authed({ permission: "admin.settings.write", elevated: true }, async ({ user, params, body }) => {
  const b = z.object({ method: z.enum(["SOLANA"]).default("SOLANA"), reference: z.string().min(6).max(200) }).parse(body);
  const r = await markCommissionPaid(params.id!, b.method, b.reference);
  await audit({ action: "admin.affiliate_paid", actorId: user.id, targetType: "affiliate_commission", targetId: params.id! });
  return r;
});
