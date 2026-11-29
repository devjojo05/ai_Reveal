import { authed } from "@/server/http";
import { upsertProvider } from "@/server/admin/admin";

export const PATCH = authed({ permission: "admin.settings.write", elevated: true }, async ({ user, params, body }) => upsertProvider(user.id, params.id!, body));
