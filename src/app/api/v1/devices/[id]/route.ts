import { authed } from "@/server/http";
import { revokeDevice } from "@/server/packages/library";

/** DELETE /api/v1/devices/:id — retire un appareil : il ne reçoit plus de clé ni de licence. */
export const DELETE = authed({ apiKeyScope: "library" }, async ({ user, params }) => revokeDevice(user.id, params.id!));
