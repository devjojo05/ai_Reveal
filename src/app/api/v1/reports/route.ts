import { authed } from "@/server/http";
import { createReport } from "@/server/admin/admin";

export const POST = authed({ apiKeyScope: "library" }, async ({ user, body }) => createReport(user.id, body));
