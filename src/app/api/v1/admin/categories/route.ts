import { authed } from "@/server/http";
import { upsertCategory } from "@/server/admin/admin";

/** POST /api/v1/admin/categories — { slug, nameFr, nameEn, icon?, sortOrder? } */
export const POST = authed({ permission: "admin.settings.write", elevated: true }, async ({ user, body }) => upsertCategory(user.id, null, body));
