import { z } from "zod";
import { apiError, ok, readJson, route } from "@/server/http";
import { confirmSolanaPayment } from "@/server/payments/solana";
import { verifyPayToken } from "@/server/payments/pay-link";
import { rateLimit } from "@/server/rate-limit";

export const POST = route<{ params: Promise<{ id: string }> }>(async (req, ctx) => {
  const { id } = await ctx.params;
  if (!verifyPayToken(id, req.nextUrl.searchParams.get("t"))) return apiError("not_found", 404);
  const limit = await rateLimit(`pay-confirm:${id}`, 30, 60_000);
  if (!limit.allowed) return apiError("rate_limited", 429, { retryAfter: limit.retryAfter });
  const { signature } = z.object({ signature: z.string().min(60).max(100) }).parse(await readJson(req));
  return ok(await confirmSolanaPayment(id, signature));
});
