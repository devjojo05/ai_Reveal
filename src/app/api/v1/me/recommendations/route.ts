import { authed } from "@/server/http";
import { recommendedFor } from "@/server/catalog/viewer";

export const GET = authed({ apiKeyScope: "library" }, async ({ user }) => recommendedFor(user.id));
