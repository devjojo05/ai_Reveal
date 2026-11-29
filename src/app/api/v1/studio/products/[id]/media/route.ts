import { authed } from "@/server/http";
import { setMedia } from "@/server/studio/studio";

export const PUT = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => setMedia(user.id, params.id!, body));
