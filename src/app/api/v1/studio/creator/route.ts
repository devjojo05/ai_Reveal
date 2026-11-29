import { authed, requireElevated } from "@/server/http";
import { becomeCreator, updateCreatorProfile } from "@/server/studio/studio";

export const POST = authed({ apiKeyScope: "studio" }, async ({ user, body }) => becomeCreator(user.id, body));

export const PATCH = authed({ permission: "studio.access", apiKeyScope: "studio" }, async (a) => {
  if (a.body && typeof a.body === "object" && "payoutWallet" in a.body) requireElevated(a);
  return updateCreatorProfile(a.user.id, a.body);
});
