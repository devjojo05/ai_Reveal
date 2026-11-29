import { authed } from "@/server/http";
import { db } from "@/server/db";
import { createApiKey, publicKey } from "@/server/developers/api-keys";

export const GET = authed({ permission: "developer.access" }, async ({ user }) =>
  (await db.apiKey.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" } })).map(publicKey),
);

export const POST = authed({ permission: "developer.access", elevated: true }, async ({ user, body }) => createApiKey(user.id, body));
