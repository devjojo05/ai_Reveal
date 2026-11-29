import { authed } from "@/server/http";
import { affiliateSummary } from "@/server/affiliate/affiliate";

export const GET = authed(null, async ({ user }) => affiliateSummary(user.id));
