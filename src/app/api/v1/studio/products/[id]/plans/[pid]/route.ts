import { authed } from "@/server/http";
import { setPlanActive, upsertPlan } from "@/server/studio/studio";

export const PATCH = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => {
  const b = body as Record<string, unknown> | undefined;
  if (b && Object.keys(b).length === 1 && typeof b.active === "boolean") return setPlanActive(user.id, params.id!, params.pid!, b.active);
  return upsertPlan(user.id, params.id!, params.pid!, body);
});
