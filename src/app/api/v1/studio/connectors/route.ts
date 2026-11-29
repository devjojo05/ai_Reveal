import { authed } from "@/server/http";
import { createConnector, listConnectors } from "@/server/studio/studio";

export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, body }) => createConnector(user.id, body));

export const GET = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user }) => listConnectors(user.id));
