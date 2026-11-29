import { authed } from "@/server/http";
import { getLibrary } from "@/server/packages/library";

export const GET = authed({ apiKeyScope: "library" }, async ({ user }) => getLibrary(user.id));
