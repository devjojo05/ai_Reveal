import { authed } from "@/server/http";
import { createVersion } from "@/server/studio/studio";

/** POST /api/v1/studio/products/:id/versions — { version, connectorId, config, changelog?, activate? } */
export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => createVersion(user.id, params.id!, body));
