import { authed } from "@/server/http";
import { createReport } from "@/server/admin/admin";

/** POST /api/v1/reports — { targetType, targetId, reason, details? } : signalement. */
export const POST = authed(null, async ({ user, body }) => createReport(user.id, body));
