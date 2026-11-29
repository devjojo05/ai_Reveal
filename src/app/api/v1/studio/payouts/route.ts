import { authed } from "@/server/http";
import { requestPayout } from "@/server/studio/studio";

export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, body }) => requestPayout(user.id, body));
