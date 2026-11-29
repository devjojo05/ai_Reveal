import { ok, readJson, route } from "@/server/http";
import { pollDeviceLogin } from "@/server/developers/device";

export const POST = route(async (req) => {
  const body = (await readJson(req)) as { deviceCode?: unknown };
  return ok(await pollDeviceLogin(body?.deviceCode));
});
