import { authed } from "@/server/http";
import { upsertProvider } from "@/server/admin/admin";

/** POST /api/v1/admin/providers — fournisseur IA partenaire (la clé reste dans une variable d'environnement). */
export const POST = authed({ permission: "admin.settings.write", elevated: true }, async ({ user, body }) => upsertProvider(user.id, null, body));
