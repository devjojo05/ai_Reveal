import { authed } from "@/server/http";
import { runProduct } from "@/server/ai/run";

export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => runProduct(params.id!, { userId: user.id }, body, "owner_test"));
