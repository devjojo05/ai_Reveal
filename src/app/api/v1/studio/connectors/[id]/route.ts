import { authed } from "@/server/http";
import { updateConnector } from "@/server/studio/studio";

export const PATCH = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => updateConnector(user.id, params.id!, body));
