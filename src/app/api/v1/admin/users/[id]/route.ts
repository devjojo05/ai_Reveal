import { z } from "zod";
import { authed } from "@/server/http";
import { setRole, setUserStatus } from "@/server/admin/admin";
import { hasPermission } from "@/lib/rbac";
import { AdminError } from "@/server/admin/admin";

/** PATCH /api/v1/admin/users/:id — { status, reason? } ou { role, grant }. */
export const PATCH = authed({ permission: "admin.users.manage", elevated: true }, async ({ user, params, body }) => {
  const b = z.object({
    status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
    reason: z.string().max(500).optional(),
    role: z.enum(["CREATOR", "DEVELOPER", "ENTERPRISE", "ADMIN"]).optional(),
    grant: z.boolean().optional(),
  }).parse(body);
  if (b.role) {
    if (!hasPermission(user.roles, "admin.roles.grant")) throw new AdminError("forbidden", 403);
    await setRole(user.id, params.id!, b.role, b.grant ?? true);
  }
  if (b.status) await setUserStatus(user.id, params.id!, b.status, b.reason);
  return { updated: true };
});
