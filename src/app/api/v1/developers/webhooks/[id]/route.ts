import { authed } from "@/server/http";
import { deleteWebhook } from "@/server/developers/api-keys";

/** DELETE /api/v1/developers/webhooks/:id */
export const DELETE = authed({ permission: "developer.access" }, async ({ user, params }) => ({ deleted: await deleteWebhook(user.id, params.id!) }));
