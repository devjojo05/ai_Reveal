import { authed } from "@/server/http";
import { submitForReview } from "@/server/studio/studio";

export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params }) => submitForReview(user.id, params.id!));
