import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

interface Key {
  id: string;
  bytes: Buffer;
}

function parseKey(raw: string): Key {
  const bytes = Buffer.from(raw.trim(), "base64");
  if (bytes.length !== 32) throw new Error("Clé de chiffrement invalide (32 octets base64 attendus).");
  return { id: createHash("sha256").update(bytes).digest("hex").slice(0, 8), bytes };
}

function currentKey(): Key {
  const raw = process.env.ENCRYPTION_KEY ?? "";
  if (!raw) throw new Error("ENCRYPTION_KEY manquante (32 octets base64 attendus).");
  return parseKey(raw);
}

function allKeys(): Key[] {
  const previous = (process.env.ENCRYPTION_KEY_PREVIOUS ?? "").split(",").map((s) => s.trim()).filter(Boolean).map(parseKey);
  return [currentKey(), ...previous];
}

export const currentKeyId = () => currentKey().id;

export function encryptSecret(plaintext: string): string {
  const key = currentKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key.bytes, iv);
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return ["v2", key.id, iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}

function open(key: Buffer, ivB64: string, tagB64: string, dataB64: string): string {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
}

export function decryptSecret(payload: string): string {
  const parts = payload.split(".");
  if (parts[0] === "v2" && parts.length === 5) {
    const [, kid, iv, tag, data] = parts as [string, string, string, string, string];
    const key = allKeys().find((k) => k.id === kid);
    if (!key) throw new Error("Secret chiffré avec une clé inconnue (ENCRYPTION_KEY_PREVIOUS ?).");
    return open(key.bytes, iv, tag, data);
  }
  if (parts[0] === "v1" && parts.length === 4) {
    const [, iv, tag, data] = parts as [string, string, string, string];
    for (const key of allKeys()) {
      try {
        return open(key.bytes, iv, tag, data);
      } catch {
      }
    }
    throw new Error("Secret chiffré illisible avec les clés connues.");
  }
  throw new Error("Secret chiffré illisible.");
}

export function needsReencryption(payload: string): boolean {
  const parts = payload.split(".");
  return !(parts[0] === "v2" && parts[1] === currentKeyId());
}

export function maskSecret(secret: string): string {
  if (secret.length <= 8) return "••••";
  return `${secret.slice(0, 3)}…${secret.slice(-4)}`;
}
