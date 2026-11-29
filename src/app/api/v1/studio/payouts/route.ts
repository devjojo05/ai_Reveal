import { authed } from "@/server/http";
import { requestPayout } from "@/server/studio/studio";

/** POST /api/v1/studio/payouts — { currency, amount, method, destination? } : demande de retrait. */
export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, body }) => requestPayout(user.id, body));
