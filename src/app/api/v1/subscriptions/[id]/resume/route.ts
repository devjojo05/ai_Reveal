import { authed } from "@/server/http";
import { resumeSubscription } from "@/server/billing/subscriptions";

/** POST /api/v1/subscriptions/:id/resume — annule une résiliation programmée. */
export const POST = authed(null, async ({ user, params }) => resumeSubscription(user.id, params.id!));
