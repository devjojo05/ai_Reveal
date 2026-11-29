import { authed } from "@/server/http";
import { revokeApiKey } from "@/server/developers/api-keys";

export const DELETE = authed({ permission: "developer.access" }, async ({ user, params }) => ({ revoked: await revokeApiKey(user.id, params.id!) }));
