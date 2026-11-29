import { z } from "zod";
import { authed } from "@/server/http";
import { startTrial } from "@/server/billing/subscriptions";

/** POST /api/v1/trials — { planId } : démarre un essai gratuit. */
export const POST = authed(null, async ({ user, body }) => startTrial(user.id, z.object({ planId: z.string() }).parse(body).planId));
