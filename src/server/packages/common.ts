import path from "node:path";
import type { KeyObject } from "node:crypto";
import { loadPrivateKey, publicKeyOf } from "@/lib/packages/signing";

/** Erreurs métier des IA locales (paquets, appareils, licences). */
export class PackageError extends Error {
  constructor(public readonly code: string, public readonly status = 422, public readonly details?: Record<string, string>) {
    super(code);
  }
}

/**
 * Clé de signature de la plateforme (ed25519), variable PACKAGE_SIGNING_KEY (PKCS#8 en base64).
 * Sans elle, aucun paquet ne peut être validé ni aucune licence délivrée : « Configuration requise ».
 * Générer une paire : npm run keys:signing
 */
let cached: { key: KeyObject; publicKey: string } | null | undefined;

export function platformSigningKey(): { key: KeyObject; publicKey: string } | null {
  if (cached !== undefined) return cached;
  const raw = process.env.PACKAGE_SIGNING_KEY?.trim();
  if (!raw) return (cached = null);
  const key = loadPrivateKey(raw);
  return (cached = { key, publicKey: publicKeyOf(key) });
}

export function requireSigningKey() {
  const k = platformSigningKey();
  if (!k) throw new PackageError("signing_not_configured", 503);
  return k;
}

/** Stockage des fichiers de paquets hébergés par la plateforme (disque local ; volume partagé si plusieurs serveurs). */
export function packageDir(): string {
  const custom = process.env.PACKAGE_DIR;
  return custom ? path.resolve(/*turbopackIgnore: true*/ custom) : path.join(/*turbopackIgnore: true*/ process.cwd(), ".data", "packages");
}

export const STORAGE_KEY_RE = /^[A-Za-z0-9_-]{16,64}\.aimenc$/;

export function storagePath(storageKey: string): string {
  if (!STORAGE_KEY_RE.test(storageKey)) throw new PackageError("storage_key_invalid", 400);
  return path.join(/*turbopackIgnore: true*/ packageDir(), storageKey);
}

/** Espace disque à toujours laisser libre sur le serveur (MIN_FREE_DISK_GB, 5 Go par défaut) : au-delà, les envois sont refusés. */
export function minFreeDiskBytes(): bigint {
  const gb = Number(process.env.MIN_FREE_DISK_GB ?? 5);
  return BigInt(Math.round((Number.isFinite(gb) && gb >= 0 ? gb : 5) * 1024)) * 1024n * 1024n;
}

/** Refuse un envoi qui laisserait moins que la marge d'espace libre sur le disque du stockage. */
export async function assertDiskSpace(needed: bigint) {
  const { mkdir, statfs } = await import("node:fs/promises");
  await mkdir(packageDir(), { recursive: true });
  const s = await statfs(packageDir(), { bigint: true });
  if (s.bavail * s.bsize - needed < minFreeDiskBytes()) throw new PackageError("storage_full", 507);
}

/** Taille maximale d'un envoi partiel (les gros fichiers sont envoyés en plusieurs morceaux, avec reprise). */
export const MAX_UPLOAD_PART = 64 * 1024 * 1024;
export const MAX_FILE_SIZE = 200n * 1024n * 1024n * 1024n;
