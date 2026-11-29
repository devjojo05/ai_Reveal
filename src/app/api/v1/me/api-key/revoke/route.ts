import { apiError, authed } from "@/server/http";
import { revokeApiKey } from "@/server/developers/api-keys";

/**
 * POST /api/v1/me/api-key/revoke — la clé API utilisée pour cet appel se révoque elle-même.
 * Utilisé à la déconnexion de la CLI et de l'app de bureau : la clé cesse de fonctionner sur le serveur,
 * pas seulement sur le poste. Une clé ne peut révoquer qu'elle-même.
 */
export const POST = authed({ apiKeyScope: "any" }, async ({ user, apiKeyId }) => {
  if (!apiKeyId) return apiError("api_key_required", 400);
  return { revoked: await revokeApiKey(user.id, apiKeyId) };
});
