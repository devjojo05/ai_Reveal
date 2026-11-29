import { authed } from "@/server/http";
import { cancelSubscription } from "@/server/billing/subscriptions";

export const POST = authed(null, async ({ user, params }) => cancelSubscription(user.id, params.id!));
