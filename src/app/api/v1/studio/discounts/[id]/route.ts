import { authed } from "@/server/http";
import { upsertDiscount } from "@/server/studio/studio";

export const PATCH = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => upsertDiscount(user.id, params.id!, body));
