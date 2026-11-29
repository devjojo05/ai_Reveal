import { z } from "zod";
import { authed } from "@/server/http";
import { deleteAccount } from "@/server/account/account";
import { clearSessionCookie } from "@/server/auth/current";

export const POST = authed({ elevated: true }, async ({ user, body }) => {
  await deleteAccount(user.id, z.object({ confirmation: z.string().max(20) }).parse(body).confirmation.trim());
  await clearSessionCookie();
  return { deleted: true };
});
