import { z } from "zod";
import { authed } from "@/server/http";
import { processPayout } from "@/server/admin/admin";

/** POST /api/v1/admin/payouts/:id — { action: pay|reject, reference?, note? } */
export const POST = authed({ permission: "admin.settings.write", elevated: true }, async ({ user, params, body }) => {
  const b = z.object({ action: z.enum(["pay", "reject"]), reference: z.string().max(200).optional(), note: z.string().max(500).optional() }).parse(body);
  return processPayout(user.id, params.id!, b.action, b.reference, b.note);
});
