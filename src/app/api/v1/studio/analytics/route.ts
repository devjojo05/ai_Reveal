import { authed } from "@/server/http";
import { requireCreator } from "@/server/studio/studio";
import { creatorAnalytics } from "@/server/studio/analytics";

/** GET /api/v1/studio/analytics?days=30 */
export const GET = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, req }) => {
  const creator = await requireCreator(user.id);
  const days = Math.min(365, Math.max(1, Number(req.nextUrl.searchParams.get("days") ?? 30) || 30));
  return creatorAnalytics(creator.id, { from: new Date(Date.now() - days * 86_400_000), to: new Date() });
});
