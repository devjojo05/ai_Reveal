import { ok, route } from "@/server/http";
import { searchProducts, searchSchema } from "@/server/catalog/catalog";

export const GET = route(async (req) => {
  const params = searchSchema.parse(Object.fromEntries(req.nextUrl.searchParams));
  return ok(await searchProducts(params));
});
