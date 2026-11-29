import { z } from "zod";
import { authed } from "@/server/http";
import { moderateProduct } from "@/server/admin/admin";

/** POST /api/v1/admin/products/:id — { decision: approve|reject|suspend|feature|unfeature, reason? } */
export const POST = authed({ permission: "admin.access", elevated: true }, async ({ user, params, body }) => {
  const b = z.object({ decision: z.enum(["approve", "reject", "suspend", "feature", "unfeature"]), reason: z.string().max(1000).optional() }).parse(body);
  return moderateProduct(user.id, params.id!, b.decision, b.reason);
});
