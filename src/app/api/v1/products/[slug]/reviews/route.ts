import { apiError, authed } from "@/server/http";
import { db } from "@/server/db";
import { upsertReview } from "@/server/catalog/catalog";

/** POST /api/v1/products/:slug/reviews — { rating, title?, body } (clients uniquement). */
export const POST = authed(null, async ({ user, params, body }) => {
  const p = await db.product.findUnique({ where: { slug: params.slug! } });
  if (!p) return apiError("not_found", 404);
  return upsertReview(user.id, p.id, body);
});
