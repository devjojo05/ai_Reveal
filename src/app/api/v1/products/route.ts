import { ok, route } from "@/server/http";
import { searchProducts, searchSchema } from "@/server/catalog/catalog";

/** GET /api/v1/products?q=&category=&type=&model=&maxPrice=&currency=&sort=&page= — catalogue public. */
export const GET = route(async (req) => {
  const params = searchSchema.parse(Object.fromEntries(req.nextUrl.searchParams));
  return ok(await searchProducts(params));
});
