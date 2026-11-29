import { z } from "zod";
import { authed } from "@/server/http";
import { decideDeviceLogin } from "@/server/developers/device";

/** POST /api/v1/cli/device/approve — { userCode, approve } : décision de l'utilisateur connecté (session uniquement). */
export const POST = authed({ elevated: true }, async ({ user, body }) => {
  const b = z.object({ userCode: z.string().min(8).max(12), approve: z.boolean() }).parse(body);
  return decideDeviceLogin(user.id, b.userCode, b.approve);
});
