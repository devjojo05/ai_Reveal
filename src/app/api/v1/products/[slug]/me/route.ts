import { apiError, authed } from "@/server/http";
import { productForViewer } from "@/server/catalog/viewer";

export const GET = authed({ apiKeyScope: "library" }, async ({ user, params }) => (await productForViewer(user.id, params.slug!)) ?? apiError("not_found", 404));
