import { z } from "zod";
import { authed } from "@/server/http";
import { resolveReport } from "@/server/admin/admin";

/** POST /api/v1/admin/reports/:id — { status: RESOLVED|DISMISSED, resolution } */
export const POST = authed({ permission: "admin.access", elevated: true }, async ({ user, params, body }) => {
  const b = z.object({ status: z.enum(["RESOLVED", "DISMISSED"]), resolution: z.string().min(3).max(1000) }).parse(body);
  return resolveReport(user.id, params.id!, b.status, b.resolution);
});
