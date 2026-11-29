import { z } from "zod";
import { authed } from "@/server/http";
import { startTrial } from "@/server/billing/subscriptions";

export const POST = authed(null, async ({ user, body }) => startTrial(user.id, z.object({ planId: z.string() }).parse(body).planId));
