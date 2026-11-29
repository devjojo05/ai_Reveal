import { authed } from "@/server/http";
import { revokeSessionById } from "@/server/account/account";

/** DELETE /api/v1/me/sessions/:id — déconnecte un appareil. */
export const DELETE = authed(null, async ({ user, params }) => ({ revoked: await revokeSessionById(user.id, params.id!) }));
