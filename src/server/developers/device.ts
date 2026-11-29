import { randomInt } from "node:crypto";
import { db } from "../db";
import { env } from "../env";
import { audit } from "../audit";
import { rateLimit } from "../rate-limit";
import { decryptSecret, encryptSecret } from "../crypto/secrets";
import { generateToken, hashToken } from "../crypto/tokens";
import { createApiKey } from "./api-keys";

/**
 * Connexion de l'outil en ligne de commande (« device authorization flow »).
 *
 *  1. `aimarket login` demande un couple (code secret, code court) ;
 *  2. le terminal affiche le code court et ouvre /cli/authorize ;
 *  3. l'utilisateur, connecté par son wallet, vérifie le code et approuve ;
 *  4. la CLI, qui interroge régulièrement le serveur, reçoit UNE fois une clé
 *     API dédiée (périmètres « run » et « studio », jamais l'administration).
 *
 * Le wallet ne quitte jamais le navigateur ; la clé est révocable à tout moment
 * dans l'espace développeur.
 */

export const DEVICE_TTL_MS = 10 * 60_000;
export const POLL_INTERVAL_S = 3;
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // sans 0/O, 1/I/L

export class DeviceError extends Error {
  constructor(public readonly code: string, public readonly status = 400) {
    super(code);
  }
}

function userCode(): string {
  const pick = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return `${pick()}-${pick()}`;
}

export const normalizeUserCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^(.{4})(.{4})$/, "$1-$2");

export async function startDeviceLogin(clientKey: string, rawClientName: unknown, requestIp: string | null = null) {
  const limit = await rateLimit(`cli-device:${clientKey}`, 10, 10 * 60_000);
  if (!limit.allowed) throw new DeviceError("rate_limited", 429);
  const clientName = (typeof rawClientName === "string" ? rawClientName : "").replace(/[^\p{L}\p{N} ._@()-]/gu, "").trim().slice(0, 60) || "CLI";
  const deviceCode = generateToken(32);
  let code = userCode();
  for (let i = 0; i < 5 && (await db.cliDeviceRequest.findUnique({ where: { userCode: code } })); i++) code = userCode();
  await db.cliDeviceRequest.create({
    data: { deviceCodeHash: hashToken(deviceCode), userCode: code, clientName, requestIp: requestIp?.slice(0, 64) ?? null, expiresAt: new Date(Date.now() + DEVICE_TTL_MS) },
  });
  const base = env().APP_URL;
  return {
    deviceCode,
    userCode: code,
    verificationUri: `${base}/cli/authorize`,
    verificationUriComplete: `${base}/cli/authorize?code=${encodeURIComponent(code)}`,
    expiresIn: DEVICE_TTL_MS / 1000,
    interval: POLL_INTERVAL_S,
  };
}

/** Demande en attente, pour la page d'approbation. */
export async function findPendingRequest(rawCode: string) {
  const code = normalizeUserCode(rawCode);
  const req = await db.cliDeviceRequest.findUnique({ where: { userCode: code } });
  if (!req || req.status !== "PENDING" || req.expiresAt < new Date()) return null;
  return req;
}

/** Approbation (ou refus) par l'utilisateur connecté. Crée la clé API dédiée. */
export async function decideDeviceLogin(userId: string, rawCode: string, approve: boolean) {
  const code = normalizeUserCode(rawCode);
  const limit = await rateLimit(`cli-approve:${userId}`, 20, 10 * 60_000);
  if (!limit.allowed) throw new DeviceError("rate_limited", 429);
  const req = await db.cliDeviceRequest.findUnique({ where: { userCode: code } });
  if (!req || req.status !== "PENDING" || req.expiresAt < new Date()) throw new DeviceError("device_code_invalid", 404);

  if (!approve) {
    await db.cliDeviceRequest.updateMany({ where: { id: req.id, status: "PENDING" }, data: { status: "DENIED", userId } });
    return { approved: false };
  }
  const { key, record } = await createApiKey(userId, { name: `CLI · ${req.clientName}`.slice(0, 60), scopes: ["run", "studio", "library"], rateLimitPerMin: 240 }, { notify: false });
  // Transition atomique : une demande ne peut être approuvée qu'une fois.
  const { count } = await db.cliDeviceRequest.updateMany({
    where: { id: req.id, status: "PENDING" },
    data: { status: "APPROVED", userId, apiKeyId: record.id, keyEncrypted: encryptSecret(key), approvedAt: new Date() },
  });
  if (count !== 1) {
    await db.apiKey.update({ where: { id: record.id }, data: { revokedAt: new Date() } });
    throw new DeviceError("device_code_invalid", 409);
  }
  await audit({ action: "developer.cli_authorized", actorId: userId, targetType: "api_key", targetId: record.id, metadata: { client: req.clientName, ip: req.requestIp } });
  const { notifySecurity } = await import("../security-notify");
  await notifySecurity(userId, "device_approved", `${req.clientName}${req.requestIp ? ` · ${req.requestIp}` : ""}`);
  return { approved: true };
}

export type PollResult =
  | { status: "pending"; interval: number }
  | { status: "denied" }
  | { status: "expired" }
  | { status: "approved"; apiKey: string };

/** Interrogation par la CLI. La clé n'est remise qu'une seule fois puis effacée du serveur. */
export async function pollDeviceLogin(deviceCode: unknown): Promise<PollResult> {
  if (typeof deviceCode !== "string" || deviceCode.length < 20 || deviceCode.length > 100) throw new DeviceError("device_code_invalid");
  const deviceCodeHash = hashToken(deviceCode);
  const limit = await rateLimit(`cli-poll:${deviceCodeHash}`, 60 / POLL_INTERVAL_S + 10, 60_000);
  if (!limit.allowed) throw new DeviceError("slow_down", 429);
  const req = await db.cliDeviceRequest.findUnique({ where: { deviceCodeHash } });
  if (!req) throw new DeviceError("device_code_invalid", 404);
  if (req.status === "DENIED") return { status: "denied" };
  if (req.status === "CONSUMED") return { status: "expired" };
  if (req.status === "PENDING") return req.expiresAt < new Date() ? { status: "expired" } : { status: "pending", interval: POLL_INTERVAL_S };

  // APPROVED : remise unique, atomique.
  const { count } = await db.cliDeviceRequest.updateMany({
    where: { id: req.id, status: "APPROVED" },
    data: { status: "CONSUMED", keyEncrypted: null },
  });
  if (count !== 1 || !req.keyEncrypted) return { status: "expired" };
  return { status: "approved", apiKey: decryptSecret(req.keyEncrypted) };
}

/** Nettoyage (worker) : demandes expirées. */
export async function purgeDeviceRequests(): Promise<number> {
  const { count } = await db.cliDeviceRequest.deleteMany({
    where: { OR: [{ expiresAt: { lt: new Date(Date.now() - 86_400_000) } }, { status: "CONSUMED", createdAt: { lt: new Date(Date.now() - 86_400_000) } }] },
  });
  return count;
}
