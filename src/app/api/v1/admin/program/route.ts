import { authed } from "@/server/http";
import { grantMember } from "@/server/program/program";

export const POST = authed({ permission: "admin.access", elevated: true }, async ({ user, body }) => grantMember(user.id, body));
