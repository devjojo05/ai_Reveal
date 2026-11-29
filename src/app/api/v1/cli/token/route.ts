import { ok, readJson, route } from "@/server/http";
import { pollDeviceLogin } from "@/server/developers/device";

/**
 * POST /api/v1/cli/token — { deviceCode } → { status: pending | denied | expired | approved, apiKey? }
 * La clé n'est remise qu'une seule fois.
 */
export const POST = route(async (req) => {
  const body = (await readJson(req)) as { deviceCode?: unknown };
  return ok(await pollDeviceLogin(body?.deviceCode));
});
