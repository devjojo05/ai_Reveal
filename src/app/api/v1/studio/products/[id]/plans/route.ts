import { authed } from "@/server/http";
import { upsertPlan } from "@/server/studio/studio";

/** POST /api/v1/studio/products/:id/plans — crée une offre tarifaire. */
export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => upsertPlan(user.id, params.id!, null, body));
