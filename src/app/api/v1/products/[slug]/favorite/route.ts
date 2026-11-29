import { apiError, authed } from "@/server/http";
import { db } from "@/server/db";
import { toggleFavorite } from "@/server/catalog/catalog";

/** POST /api/v1/products/:slug/favorite — ajoute ou retire des favoris. */
export const POST = authed(null, async ({ user, params }) => {
  const p = await db.product.findUnique({ where: { slug: params.slug! } });
  if (!p || p.status !== "PUBLISHED") return apiError("not_found", 404);
  return { favorite: await toggleFavorite(user.id, p.id) };
});
