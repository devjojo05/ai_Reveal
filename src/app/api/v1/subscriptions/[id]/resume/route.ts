import { authed } from "@/server/http";
import { resumeSubscription } from "@/server/billing/subscriptions";

export const POST = authed(null, async ({ user, params }) => resumeSubscription(user.id, params.id!));
