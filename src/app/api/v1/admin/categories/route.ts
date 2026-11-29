import { authed } from "@/server/http";
import { upsertCategory } from "@/server/admin/admin";

export const POST = authed({ permission: "admin.settings.write", elevated: true }, async ({ user, body }) => upsertCategory(user.id, null, body));
