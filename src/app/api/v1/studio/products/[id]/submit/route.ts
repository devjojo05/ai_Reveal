import { authed } from "@/server/http";
import { submitForReview } from "@/server/studio/studio";

/** POST /api/v1/studio/products/:id/submit — publication (après validation si activée). */
export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params }) => submitForReview(user.id, params.id!));
