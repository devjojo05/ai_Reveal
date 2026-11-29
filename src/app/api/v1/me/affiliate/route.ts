import { authed } from "@/server/http";
import { affiliateSummary } from "@/server/affiliate/affiliate";

/** GET /api/v1/me/affiliate — code, parrainages, conversions et gains. */
export const GET = authed(null, async ({ user }) => affiliateSummary(user.id));
