import { authed } from "@/server/http";
import { productUsage } from "@/server/studio/studio";

/** GET /api/v1/studio/products/:id/usage?limit=50 — dernières exécutions (sans le contenu des échanges). */
export const GET = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, req }) =>
  productUsage(user.id, params.id!, Number(req.nextUrl.searchParams.get("limit") ?? 50) || 50),
);
