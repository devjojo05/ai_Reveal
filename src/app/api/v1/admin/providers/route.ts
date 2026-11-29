import { authed } from "@/server/http";
import { upsertProvider } from "@/server/admin/admin";

export const POST = authed({ permission: "admin.settings.write", elevated: true }, async ({ user, body }) => upsertProvider(user.id, null, body));
