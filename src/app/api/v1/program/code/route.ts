import { authed } from "@/server/http";
import { setVanityCode } from "@/server/program/program";

export const POST = authed({ apiKeyScope: "any" }, async ({ user, body }) => setVanityCode(user.id, body));
