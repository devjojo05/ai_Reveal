import { authed } from "@/server/http";
import { getMyProduct, updateProduct } from "@/server/studio/studio";

/** PATCH /api/v1/studio/products/:id */
export const PATCH = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => updateProduct(user.id, params.id!, body));

/** GET /api/v1/studio/products/:id — détail complet (versions, offres, médias). */
export const GET = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params }) => getMyProduct(user.id, params.id!));
