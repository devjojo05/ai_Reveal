import { authed } from "@/server/http";
import { revokeSessionById } from "@/server/account/account";

export const DELETE = authed(null, async ({ user, params }) => ({ revoked: await revokeSessionById(user.id, params.id!) }));
