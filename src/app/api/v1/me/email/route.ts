import { z } from "zod";
import { authed } from "@/server/http";
import { removeEmail, setEmail } from "@/server/auth/service";

/**
 * POST /api/v1/me/email — { email } : ajoute ou remplace l'e-mail facultatif (lien de confirmation envoyé).
 * L'e-mail reçoit les alertes de sécurité : le changer exige une signature récente du wallet.
 */
export const POST = authed({ elevated: true }, async ({ user, body }) => setEmail(user.id, z.object({ email: z.string().max(254) }).parse(body).email));

/** DELETE /api/v1/me/email — retire l'e-mail du compte (signature récente du wallet exigée). */
export const DELETE = authed({ elevated: true }, async ({ user }) => {
  await removeEmail(user.id);
  return { removed: true };
});
