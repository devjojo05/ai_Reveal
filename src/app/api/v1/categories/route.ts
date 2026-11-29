import { ok, route } from "@/server/http";
import { db } from "@/server/db";

export const GET = route(async () => ok(await db.category.findMany({ orderBy: [{ sortOrder: "asc" }, { slug: "asc" }] })));
