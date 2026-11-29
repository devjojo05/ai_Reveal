import { ok, route } from "@/server/http";
import { db } from "@/server/db";

/** GET /api/v1/categories */
export const GET = route(async () => ok(await db.category.findMany({ orderBy: [{ sortOrder: "asc" }, { slug: "asc" }] })));
