import { apiActor, apiError, ok, readJson, route, assertSameOrigin } from "@/server/http";
import { db } from "@/server/db";
import { runProduct } from "@/server/ai/run";

export const POST = route<{ params: Promise<{ slug: string }> }>(async (req, ctx) => {
  const actor = await apiActor(req);
  if (!actor) return apiError("unauthorized", 401);
  if (actor.via === "session") assertSameOrigin(req);
  const { slug } = await ctx.params;
  const product = await db.product.findUnique({ where: { slug }, select: { id: true } });
  if (!product) return apiError("not_found", 404);
  const body = (await readJson(req)) as { mode?: string };
  const mode = actor.via === "session" && body?.mode === "playground" ? "playground" : "paid";
  return ok(await runProduct(product.id, actor, body, mode));
});
