import { authed } from "@/server/http";
import { runProduct } from "@/server/ai/run";

/** POST /api/v1/studio/products/:id/test — { messages } : le créateur teste son IA (même en brouillon). */
export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => runProduct(params.id!, { userId: user.id }, body, "owner_test"));
