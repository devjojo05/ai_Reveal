import { authed } from "@/server/http";
import { listDiscounts, upsertDiscount } from "@/server/studio/studio";

export const GET = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user }) => listDiscounts(user.id));
export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, body }) => upsertDiscount(user.id, null, body));
