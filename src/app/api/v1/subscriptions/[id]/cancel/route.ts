import { authed } from "@/server/http";
import { cancelSubscription } from "@/server/billing/subscriptions";

/** POST /api/v1/subscriptions/:id/cancel — annulation en fin de période. */
export const POST = authed(null, async ({ user, params }) => cancelSubscription(user.id, params.id!));
