import { authed } from "@/server/http";
import { createProduct, listMyProducts } from "@/server/studio/studio";

/** POST /api/v1/studio/products — crée un produit (brouillon). */
export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, body }) => createProduct(user.id, body));

/** GET /api/v1/studio/products — mes produits (statut, version active, nombre d'offres). */
export const GET = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user }) => listMyProducts(user.id));
