import { authed } from "@/server/http";
import { favoritesOf } from "@/server/catalog/viewer";

export const GET = authed({ apiKeyScope: "library" }, async ({ user }) => favoritesOf(user.id));
