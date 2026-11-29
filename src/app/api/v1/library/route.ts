import { authed } from "@/server/http";
import { getLibrary } from "@/server/packages/library";

/** GET /api/v1/library — IA locales possédées ou publiées, avec le manifeste signé de la version active. */
export const GET = authed({ apiKeyScope: "library" }, async ({ user }) => getLibrary(user.id));
