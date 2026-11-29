import { authed } from "@/server/http";
import { listDevices, registerDevice } from "@/server/packages/library";

/** GET /api/v1/devices — appareils du compte ; POST { name, publicKey } — enregistre l'appareil (3 au maximum). */
export const GET = authed({ apiKeyScope: "library" }, async ({ user }) => listDevices(user.id));
export const POST = authed({ apiKeyScope: "library" }, async ({ user, body }) => registerDevice(user.id, body));
