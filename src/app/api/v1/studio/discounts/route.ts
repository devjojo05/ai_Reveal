import { authed } from "@/server/http";
import { upsertDiscount } from "@/server/studio/studio";

/** POST /api/v1/studio/discounts — code promo ou promotion automatique. */
export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, body }) => upsertDiscount(user.id, null, body));
