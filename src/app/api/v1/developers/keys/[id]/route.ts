import { authed } from "@/server/http";
import { revokeApiKey } from "@/server/developers/api-keys";

/** DELETE /api/v1/developers/keys/:id — révoque une clé. */
export const DELETE = authed({ permission: "developer.access" }, async ({ user, params }) => ({ revoked: await revokeApiKey(user.id, params.id!) }));
