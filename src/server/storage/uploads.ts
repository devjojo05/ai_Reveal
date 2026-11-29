import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { db } from "../db";
import { audit } from "../audit";
import { rateLimit } from "../rate-limit";
import { generateToken } from "../crypto/tokens";

/**
 * Téléversement d'images (logos, bannières, captures), depuis le Studio ou la CLI.
 *
 * Sécurité :
 *  - le type est déterminé par la signature binaire du fichier (« magic bytes »),
 *    jamais par le nom ou l'en-tête déclaré ; SVG refusé (peut contenir du script) ;
 *  - 5 Mo maximum, 100 fichiers par heure et par compte ;
 *  - nom de fichier aléatoire : aucune donnée utilisateur dans le chemin ;
 *  - servi avec `nosniff` et une CSP qui interdit tout script.
 * Stockage : disque local (UPLOAD_DIR, par défaut .data/uploads). Pour plusieurs
 * serveurs, monter un volume partagé ou remplacer ce module par un stockage objet.
 */

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const UPLOAD_KEY_RE = /^[A-Za-z0-9_-]{16,64}\.(png|jpg|gif|webp)$/;
export const UPLOAD_PATH_RE = /^\/api\/v1\/files\/[A-Za-z0-9_-]{16,64}\.(png|jpg|gif|webp)$/;

export class UploadError extends Error {
  constructor(public readonly code: string, public readonly status = 422) {
    super(code);
  }
}

const TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
} as const;
export type ImageExt = keyof typeof TYPES;

/** Détecte le format réel d'une image à partir de ses premiers octets. */
export function sniffImage(bytes: Uint8Array): ImageExt | null {
  const b = (i: number) => bytes[i] ?? -1;
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47 && b(4) === 0x0d && b(5) === 0x0a && b(6) === 0x1a && b(7) === 0x0a) return "png";
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "jpg";
  if (b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x38 && (b(4) === 0x37 || b(4) === 0x39) && b(5) === 0x61) return "gif";
  if (b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50) return "webp";
  return null;
}

export const contentTypeOf = (key: string) => TYPES[key.split(".").pop() as ImageExt] ?? "application/octet-stream";

export function uploadDir(): string {
  const custom = process.env.UPLOAD_DIR;
  // Dossier choisi à l'exécution : exclu de l'analyse statique du bundler (sinon tout le projet serait embarqué).
  return custom ? path.resolve(/*turbopackIgnore: true*/ custom) : path.join(/*turbopackIgnore: true*/ process.cwd(), ".data", "uploads");
}

export async function saveUpload(userId: string, bytes: Uint8Array) {
  const limit = await rateLimit(`upload:${userId}`, 100, 3600_000);
  if (!limit.allowed) throw new UploadError("rate_limited", 429);
  if (bytes.byteLength === 0) throw new UploadError("file_empty");
  if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new UploadError("file_too_large", 413);
  const ext = sniffImage(bytes);
  if (!ext) throw new UploadError("file_type_not_allowed", 415);

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  // Même fichier déjà envoyé par ce compte : on renvoie l'existant (pas de doublon).
  const existing = await db.upload.findFirst({ where: { userId, sha256 } });
  if (existing) return { key: existing.key, url: `/api/v1/files/${existing.key}`, size: existing.size, contentType: existing.contentType, reused: true };

  const key = `${generateToken(18)}.${ext}`;
  const dir = uploadDir();
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(/*turbopackIgnore: true*/ dir, key), bytes, { flag: "wx" });
  const record = await db.upload.create({ data: { key, userId, contentType: TYPES[ext], size: bytes.byteLength, sha256 } });
  await audit({ action: "storage.uploaded", actorId: userId, targetType: "upload", targetId: record.id, metadata: { size: record.size, type: record.contentType } });
  return { key, url: `/api/v1/files/${key}`, size: record.size, contentType: record.contentType, reused: false };
}

export async function readUpload(key: string): Promise<{ bytes: Buffer; contentType: string } | null> {
  if (!UPLOAD_KEY_RE.test(key)) return null;
  const record = await db.upload.findUnique({ where: { key } });
  if (!record) return null;
  try {
    return { bytes: await readFile(path.join(/*turbopackIgnore: true*/ uploadDir(), key)), contentType: record.contentType };
  } catch {
    return null;
  }
}
