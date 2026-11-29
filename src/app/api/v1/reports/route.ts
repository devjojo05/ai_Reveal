import { authed } from "@/server/http";
import { createReport } from "@/server/admin/admin";

export const POST = authed(null, async ({ user, body }) => createReport(user.id, body));
