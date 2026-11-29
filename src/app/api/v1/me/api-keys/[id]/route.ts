import { authed } from "@/server/http";
import { revokeApiKey } from "@/server/developers/api-keys";

export const DELETE = authed(null, async ({ user, params }) => ({ revoked: await revokeApiKey(user.id, params.id!) }));
