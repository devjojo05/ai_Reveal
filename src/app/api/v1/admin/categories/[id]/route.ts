import { authed } from "@/server/http";
import { upsertCategory } from "@/server/admin/admin";

export const PATCH = authed({ permission: "admin.settings.write", elevated: true }, async ({ user, params, body }) => upsertCategory(user.id, params.id!, body));
