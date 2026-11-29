import { authed } from "@/server/http";

export const GET = authed({ apiKeyScope: "any" }, async ({ user }) => user);
