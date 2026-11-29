import { authed } from "@/server/http";
import { upsertPlan } from "@/server/studio/studio";

export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => upsertPlan(user.id, params.id!, null, body));
