import { z } from "zod";
import { authed } from "@/server/http";
import { removeEmail, setEmail } from "@/server/auth/service";

export const POST = authed({ elevated: true }, async ({ user, body }) => setEmail(user.id, z.object({ email: z.string().max(254) }).parse(body).email));

export const DELETE = authed({ elevated: true }, async ({ user }) => {
  await removeEmail(user.id);
  return { removed: true };
});
