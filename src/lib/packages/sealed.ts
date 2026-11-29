import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, type KeyObject } from "node:crypto";

/**
 * Remise d'une clé de contenu à un appareil précis (« sealed box » X25519 + HKDF-SHA256 + AES-256-GCM).
 * Le serveur chiffre la clé pour la clé publique de l'appareil ; seul cet appareil, qui garde sa clé
 * privée (protégée par le système : DPAPI sous Windows), peut la déchiffrer.
 */

const X25519_SPKI_PREFIX = Buffer.from("302a300506032b656e032100", "hex");
const INFO = Buffer.from("aimarket-key-wrap-v1", "utf8");

export function rawPublicKey(key: KeyObject): Buffer {
  return key.export({ format: "der", type: "spki" }).subarray(-32);
}

export function publicKeyFromRaw(raw: Buffer): KeyObject {
  if (raw.length !== 32) throw new Error("clé publique X25519 : 32 octets attendus");
  return createPublicKey({ key: Buffer.concat([X25519_SPKI_PREFIX, raw]), format: "der", type: "spki" });
}

export function generateDeviceKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  return {
    publicKey: rawPublicKey(publicKey).toString("base64url"),
    privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url"),
  };
}

export function isDevicePublicKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) return false;
  try {
    publicKeyFromRaw(Buffer.from(value, "base64url"));
    return true;
  } catch {
    return false;
  }
}

function kek(shared: Buffer, epk: Buffer, dpk: Buffer) {
  return Buffer.from(hkdfSync("sha256", shared, Buffer.concat([epk, dpk]), INFO, 32));
}

/** Chiffre `secret` pour l'appareil. `context` (ex. identifiants du paquet et de l'appareil) est authentifié. */
export function sealForDevice(secret: Buffer, devicePublicKey: string, context: string): string {
  const dpk = Buffer.from(devicePublicKey, "base64url");
  const eph = generateKeyPairSync("x25519");
  const epk = rawPublicKey(eph.publicKey);
  const shared = diffieHellman({ privateKey: eph.privateKey, publicKey: publicKeyFromRaw(dpk) });
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", kek(shared, epk, dpk), nonce);
  c.setAAD(Buffer.from(context, "utf8"));
  const ct = Buffer.concat([c.update(secret), c.final(), c.getAuthTag()]);
  return ["v1", epk.toString("base64url"), nonce.toString("base64url"), ct.toString("base64url")].join(".");
}

export function openOnDevice(sealed: string, devicePrivateKey: string, context: string): Buffer {
  const [v, epkB, nonceB, ctB] = sealed.split(".");
  if (v !== "v1" || !epkB || !nonceB || !ctB) throw new Error("clé scellée invalide");
  const priv = createPrivateKey({ key: Buffer.from(devicePrivateKey, "base64url"), format: "der", type: "pkcs8" });
  const dpk = rawPublicKey(createPublicKey(priv));
  const epk = Buffer.from(epkB, "base64url");
  const shared = diffieHellman({ privateKey: priv, publicKey: publicKeyFromRaw(epk) });
  const ct = Buffer.from(ctB, "base64url");
  const d = createDecipheriv("aes-256-gcm", kek(shared, epk, dpk), Buffer.from(nonceB, "base64url"));
  d.setAAD(Buffer.from(context, "utf8"));
  d.setAuthTag(ct.subarray(ct.length - 16));
  return Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
}

export const keyContext = (packageId: string, deviceId: string) => `aimarket:${packageId}:${deviceId}`;
