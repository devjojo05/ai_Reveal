import { clientIpPrefix, clientKey, ok, readJson, route } from "@/server/http";
import { startDeviceLogin } from "@/server/developers/device";

/**
 * POST /api/v1/cli/device — { clientName } → { deviceCode, userCode, verificationUri, … }
 * Démarre la connexion de l'outil en ligne de commande (public, limité par IP).
 */
export const POST = route(async (req) => {
  const body = (await readJson(req).catch(() => ({}))) as { clientName?: unknown };
  return ok(await startDeviceLogin(clientKey(req), body?.clientName, clientIpPrefix(req)));
});
