import { authed } from "@/server/http";
import { db } from "@/server/db";
import { createApiKey, publicKey } from "@/server/developers/api-keys";

/** GET /api/v1/developers/keys — mes clés (sans le secret). */
export const GET = authed({ permission: "developer.access" }, async ({ user }) =>
  (await db.apiKey.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" } })).map(publicKey),
);

/** POST /api/v1/developers/keys — { name, rateLimitPerMin? } → la clé complète, affichée une seule fois. */
export const POST = authed({ permission: "developer.access", elevated: true }, async ({ user, body }) => createApiKey(user.id, body));
