import { z } from "zod";
import { authed } from "@/server/http";
import { openDispute } from "@/server/admin/admin";

/** POST /api/v1/orders/:id/dispute — { reason } : ouvre un litige. */
export const POST = authed(null, async ({ user, params, body }) => {
  const { reason } = z.object({ reason: z.string().min(10).max(2000) }).parse(body);
  return openDispute(user.id, params.id!, reason);
});
