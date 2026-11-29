import { authed } from "@/server/http";
import { apply } from "@/server/program/program";

export const POST = authed({ apiKeyScope: "any" }, async ({ user, body }) => apply(user.id, body));
