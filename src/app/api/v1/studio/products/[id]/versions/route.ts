import { authed } from "@/server/http";
import { createVersion } from "@/server/studio/studio";

export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => createVersion(user.id, params.id!, body));
