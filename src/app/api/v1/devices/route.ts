import { authed } from "@/server/http";
import { listDevices, registerDevice } from "@/server/packages/library";

export const GET = authed({ apiKeyScope: "library" }, async ({ user }) => listDevices(user.id));
export const POST = authed({ apiKeyScope: "library" }, async ({ user, body }) => registerDevice(user.id, body));
