import { authed } from "@/server/http";
import { revokeDevice } from "@/server/packages/library";

export const DELETE = authed({ apiKeyScope: "library" }, async ({ user, params }) => revokeDevice(user.id, params.id!));
