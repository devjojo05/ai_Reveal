import { authed } from "@/server/http";
import { upsertDiscount } from "@/server/studio/studio";

export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, body }) => upsertDiscount(user.id, null, body));
