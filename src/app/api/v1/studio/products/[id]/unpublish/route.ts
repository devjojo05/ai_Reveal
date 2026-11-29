import { authed } from "@/server/http";
import { unpublishProduct } from "@/server/studio/studio";

export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params }) => unpublishProduct(user.id, params.id!));
