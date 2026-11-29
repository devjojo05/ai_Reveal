import { authed } from "@/server/http";
import { getMyProduct, updateProduct } from "@/server/studio/studio";

export const PATCH = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => updateProduct(user.id, params.id!, body));

export const GET = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params }) => getMyProduct(user.id, params.id!));
