import { apiError, authed } from "@/server/http";
import { db } from "@/server/db";
import { upsertReview } from "@/server/catalog/catalog";

export const POST = authed({ apiKeyScope: "library" }, async ({ user, params, body }) => {
  const p = await db.product.findUnique({ where: { slug: params.slug! } });
  if (!p) return apiError("not_found", 404);
  return upsertReview(user.id, p.id, body);
});
