import { z } from "zod";
import { authed } from "@/server/http";
import { approvePackage, recheckPackage, rejectPackage, revokePackage } from "@/server/packages/review";

const schema = z.object({ action: z.enum(["approve", "reject", "revoke", "recheck"]), note: z.string().max(1000).optional() });

/** POST /api/v1/admin/packages/:id — { action: approve | reject | revoke | recheck, note? } (paquets mis en attente par la vérification automatique). */
export const POST = authed({ permission: "admin.access", elevated: true }, async ({ user, params, body }) => {
  const { action, note } = schema.parse(body);
  if (action === "approve") return approvePackage(user.id, params.id!, note);
  if (action === "reject") return rejectPackage(user.id, params.id!, note ?? "");
  if (action === "recheck") return recheckPackage(user.id, params.id!);
  return revokePackage(user.id, params.id!, note ?? "");
});
