import { authed } from "@/server/http";
import { purchasesOf } from "@/server/catalog/viewer";

export const GET = authed({ apiKeyScope: "library" }, async ({ user }) => purchasesOf(user.id));
