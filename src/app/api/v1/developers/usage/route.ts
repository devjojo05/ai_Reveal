import { authed } from "@/server/http";
import { db } from "@/server/db";

/** GET /api/v1/developers/usage — mes 200 dernières requêtes. */
export const GET = authed(null, async ({ user }) =>
  db.usageEvent.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { id: true, createdAt: true, status: true, units: true, latencyMs: true, errorCode: true, isPlayground: true, apiKeyId: true, inputTokens: true, outputTokens: true, product: { select: { slug: true, name: true } } },
  }),
);
