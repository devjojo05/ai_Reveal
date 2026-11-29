import { apiError, assertSameOrigin, ok, route } from "@/server/http";
import { resendVerification } from "@/server/auth/service";
import { getCurrentUser } from "@/server/auth/current";

/** POST /api/v1/auth/resend-verification — renvoie l'e-mail de vérification de l'utilisateur connecté. */
export const POST = route(async (req) => {
  assertSameOrigin(req);
  const user = await getCurrentUser();
  if (!user) return apiError("unauthorized", 401);
  return ok(await resendVerification(user.id));
});
