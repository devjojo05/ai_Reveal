import { clientIpPrefix, clientKey, ok, readJson, route } from "@/server/http";
import { startDeviceLogin } from "@/server/developers/device";

export const POST = route(async (req) => {
  const body = (await readJson(req).catch(() => ({}))) as { clientName?: unknown };
  return ok(await startDeviceLogin(clientKey(req), body?.clientName, clientIpPrefix(req)));
});
