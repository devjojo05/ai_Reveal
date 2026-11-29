import { authed } from "@/server/http";
import { upsertDiscount } from "@/server/studio/studio";

/** PATCH /api/v1/studio/discounts/:id */
export const PATCH = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => upsertDiscount(user.id, params.id!, body));
