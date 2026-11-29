import { authed } from "@/server/http";
import { createConnector, listConnectors } from "@/server/studio/studio";

/** POST /api/v1/studio/connectors — { name, kind, baseUrl?, model?, providerId?, secret?, timeoutMs? } */
export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, body }) => createConnector(user.id, body));

/** GET /api/v1/studio/connectors — mes connecteurs (jamais le secret, seulement une empreinte masquée). */
export const GET = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user }) => listConnectors(user.id));
