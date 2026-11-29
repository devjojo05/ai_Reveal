import { authed } from "@/server/http";
import { setMedia } from "@/server/studio/studio";

/** PUT /api/v1/studio/products/:id/media — liste complète des images et vidéos (URL https). */
export const PUT = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => setMedia(user.id, params.id!, body));
