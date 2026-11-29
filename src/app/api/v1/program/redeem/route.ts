import { authed } from "@/server/http";
import { redeemCode } from "@/server/program/program";

export const POST = authed({ apiKeyScope: "any" }, async ({ user, body }) => redeemCode(user.id, body));
