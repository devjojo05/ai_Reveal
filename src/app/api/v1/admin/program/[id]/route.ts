import { authed } from "@/server/http";
import { reviewApplication } from "@/server/program/program";

export const POST = authed({ permission: "admin.access", elevated: true }, async ({ user, params, body }) => reviewApplication(user.id, params.id!, body));
