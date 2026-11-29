import { assertSameOrigin, ok, route } from "@/server/http";
import { audit } from "@/server/audit";
import { clearSessionCookie, getCurrentUser, readSessionCookie } from "@/server/auth/current";
import { revokeSession } from "@/server/auth/sessions";

/** POST /api/v1/auth/logout — révoque la session côté serveur (pas seulement le cookie). */
export const POST = route(async (req) => {
  assertSameOrigin(req);
  const token = await readSessionCookie();
  if (token) {
    const user = await getCurrentUser();
    await revokeSession(token);
    if (user) await audit({ action: "auth.logout", actorId: user.id, targetType: "user", targetId: user.id });
  }
  await clearSessionCookie();
  return ok({ loggedOut: true });
});
