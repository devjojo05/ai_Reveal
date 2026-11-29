import { authed } from "@/server/http";
import { updateConnector } from "@/server/studio/studio";

/** PATCH /api/v1/studio/connectors/:id — { name?, baseUrl?, model?, timeoutMs?, secret? } (secret rechiffré). */
export const PATCH = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => updateConnector(user.id, params.id!, body));
