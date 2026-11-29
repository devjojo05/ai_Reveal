import { z } from "zod";
import { authed } from "@/server/http";
import { resolveDispute } from "@/server/admin/admin";

/** POST /api/v1/admin/disputes/:id — { decision: refund|reject, resolution, externalReference? } */
export const POST = authed({ permission: "admin.settings.write", elevated: true }, async ({ user, params, body }) => {
  const b = z.object({ decision: z.enum(["refund", "reject"]), resolution: z.string().min(3).max(1000), externalReference: z.string().max(200).optional() }).parse(body);
  return resolveDispute(user.id, params.id!, b.decision, b.resolution, b.externalReference);
});
