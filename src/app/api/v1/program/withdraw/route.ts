import { z } from "zod";
import { authed } from "@/server/http";
import { withdraw } from "@/server/program/program";

const schema = z.object({ track: z.enum(["CREATOR", "AMBASSADOR"]) });

export const POST = authed({ apiKeyScope: "any" }, async ({ user, body }) => withdraw(user.id, schema.parse(body).track));
