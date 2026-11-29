import { authed } from "@/server/http";
import { db } from "@/server/db";
import { createWebhook } from "@/server/developers/api-keys";

export const GET = authed({ permission: "developer.access" }, async ({ user }) =>
  db.webhookEndpoint.findMany({ where: { userId: user.id }, select: { id: true, url: true, events: true, active: true, createdAt: true } }),
);

export const POST = authed({ permission: "developer.access", elevated: true }, async ({ user, body }) => createWebhook(user.id, body));
