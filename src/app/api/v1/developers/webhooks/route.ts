import { authed } from "@/server/http";
import { db } from "@/server/db";
import { createWebhook } from "@/server/developers/api-keys";

/** GET /api/v1/developers/webhooks */
export const GET = authed({ permission: "developer.access" }, async ({ user }) =>
  db.webhookEndpoint.findMany({ where: { userId: user.id }, select: { id: true, url: true, events: true, active: true, createdAt: true } }),
);

/** POST /api/v1/developers/webhooks — { url, events[] } → secret de signature (affiché une fois). */
export const POST = authed({ permission: "developer.access", elevated: true }, async ({ user, body }) => createWebhook(user.id, body));
