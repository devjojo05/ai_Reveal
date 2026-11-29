import { apiError, authed } from "@/server/http";
import { revokeApiKey } from "@/server/developers/api-keys";

export const POST = authed({ apiKeyScope: "any" }, async ({ user, apiKeyId }) => {
  if (!apiKeyId) return apiError("api_key_required", 400);
  return { revoked: await revokeApiKey(user.id, apiKeyId) };
});
