import { authed } from "@/server/http";
import { revokeApiKey } from "@/server/developers/api-keys";

/**
 * DELETE /api/v1/me/api-keys/:id — révoque une de ses clés (app de bureau, CLI, intégrations),
 * pour tout compte, même sans accès développeur. Révoquer protège : aucune confirmation exigée.
 */
export const DELETE = authed(null, async ({ user, params }) => ({ revoked: await revokeApiKey(user.id, params.id!) }));
