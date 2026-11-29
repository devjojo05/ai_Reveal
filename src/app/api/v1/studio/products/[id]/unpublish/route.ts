import { authed } from "@/server/http";
import { unpublishProduct } from "@/server/studio/studio";

/** POST /api/v1/studio/products/:id/unpublish */
export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params }) => unpublishProduct(user.id, params.id!));
