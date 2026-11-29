import { authed } from "@/server/http";
import { activateVersion } from "@/server/studio/studio";

export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params }) => {
  await activateVersion(user.id, params.id!, params.vid!);
  return { activated: true };
});
