import { authed } from "@/server/http";
import { programOverview } from "@/server/program/program";

export const GET = authed({ apiKeyScope: "any" }, async ({ user }) => programOverview(user.id));
