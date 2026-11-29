import { authed } from "@/server/http";
import { createProduct, listMyProducts } from "@/server/studio/studio";

export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, body }) => createProduct(user.id, body));

export const GET = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user }) => listMyProducts(user.id));
