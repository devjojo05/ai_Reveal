import { authed } from "@/server/http";
import { upsertProvider } from "@/server/admin/admin";

/** PATCH /api/v1/admin/providers/:id */
export const PATCH = authed({ permission: "admin.settings.write", elevated: true }, async ({ user, params, body }) => upsertProvider(user.id, params.id!, body));
