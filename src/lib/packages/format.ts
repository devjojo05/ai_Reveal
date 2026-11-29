import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { open, rename, rm, type FileHandle } from "node:fs/promises";

/**
 * Format AIMENC01 : fichier de modèle chiffré par blocs (AES-256-GCM).
 *
 *   en-tête (64 octets) : "AIMENC01" | taille de bloc u32 LE | taille en clair u64 LE | préfixe de nonce (8) | réservé
 *   blocs               : chiffré(bloc i) || étiquette GCM (16 octets), pour i = 0 … n-1
 *
 * Nonce du bloc i = préfixe (8 octets) || i (u32 BE). Données authentifiées = en-tête || i || drapeau « dernier bloc » :
 * un bloc modifié, déplacé, ou un fichier tronqué est détecté. Le chiffrement par blocs permet de vérifier et
 * de déchiffrer en flux (téléchargements de plusieurs Go, reprise sur coupure).
 * Même code dans le serveur, la CLI et l'app de bureau.
 */

export const MAGIC = Buffer.from("AIMENC01", "ascii");
export const HEADER_SIZE = 64;
export const TAG_SIZE = 16;
export const KEY_SIZE = 32;
export const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024;
export const MIN_CHUNK_SIZE = 1024;
export const MAX_CHUNK_SIZE = 64 * 1024 * 1024;

export class PackageFormatError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

export interface EncHeader {
  chunkSize: number;
  plainSize: bigint;
  noncePrefix: Buffer;
  raw: Buffer;
}

export function chunkCount(plainSize: bigint, chunkSize: number): number {
  return plainSize === 0n ? 1 : Number((plainSize + BigInt(chunkSize) - 1n) / BigInt(chunkSize));
}

export function encryptedSizeOf(plainSize: bigint, chunkSize: number): bigint {
  return BigInt(HEADER_SIZE) + plainSize + BigInt(TAG_SIZE * chunkCount(plainSize, chunkSize));
}

export function buildHeader(chunkSize: number, plainSize: bigint, noncePrefix: Buffer = randomBytes(8)): Buffer {
  if (!Number.isInteger(chunkSize) || chunkSize < MIN_CHUNK_SIZE || chunkSize > MAX_CHUNK_SIZE) throw new PackageFormatError("chunk_size_invalid");
  const h = Buffer.alloc(HEADER_SIZE);
  MAGIC.copy(h, 0);
  h.writeUInt32LE(chunkSize, 8);
  h.writeBigUInt64LE(plainSize, 12);
  noncePrefix.copy(h, 20, 0, 8);
  return h;
}

export function parseHeader(buf: Buffer): EncHeader {
  if (buf.length < HEADER_SIZE || !buf.subarray(0, 8).equals(MAGIC)) throw new PackageFormatError("not_encrypted_package");
  const chunkSize = buf.readUInt32LE(8);
  if (chunkSize < MIN_CHUNK_SIZE || chunkSize > MAX_CHUNK_SIZE) throw new PackageFormatError("chunk_size_invalid");
  return { chunkSize, plainSize: buf.readBigUInt64LE(12), noncePrefix: Buffer.from(buf.subarray(20, 28)), raw: Buffer.from(buf.subarray(0, HEADER_SIZE)) };
}

function nonceFor(prefix: Buffer, i: number): Buffer {
  const n = Buffer.alloc(12);
  prefix.copy(n, 0);
  n.writeUInt32BE(i, 8);
  return n;
}

function aadFor(header: Buffer, i: number, last: boolean): Buffer {
  const a = Buffer.alloc(HEADER_SIZE + 5);
  header.copy(a, 0);
  a.writeUInt32BE(i, HEADER_SIZE);
  a[HEADER_SIZE + 4] = last ? 1 : 0;
  return a;
}

function assertKey(key: Buffer) {
  if (key.length !== KEY_SIZE) throw new PackageFormatError("key_invalid");
}

export function encryptChunk(key: Buffer, header: EncHeader, i: number, plain: Buffer, last: boolean): Buffer {
  assertKey(key);
  const c = createCipheriv("aes-256-gcm", key, nonceFor(header.noncePrefix, i));
  c.setAAD(aadFor(header.raw, i, last));
  return Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
}

export function decryptChunk(key: Buffer, header: EncHeader, i: number, sealed: Buffer, last: boolean): Buffer {
  assertKey(key);
  if (sealed.length < TAG_SIZE) throw new PackageFormatError("chunk_truncated");
  const d = createDecipheriv("aes-256-gcm", key, nonceFor(header.noncePrefix, i));
  d.setAAD(aadFor(header.raw, i, last));
  d.setAuthTag(sealed.subarray(sealed.length - TAG_SIZE));
  try {
    return Buffer.concat([d.update(sealed.subarray(0, sealed.length - TAG_SIZE)), d.final()]);
  } catch {
    throw new PackageFormatError("chunk_authentication_failed");
  }
}

/** Taille (chiffrée) du bloc i. */
function sealedLength(header: EncHeader, i: number): number {
  const n = chunkCount(header.plainSize, header.chunkSize);
  if (i < n - 1) return header.chunkSize + TAG_SIZE;
  return Number(header.plainSize - BigInt(header.chunkSize) * BigInt(n - 1)) + TAG_SIZE;
}

async function readFully(fh: FileHandle, buf: Buffer, length: number, position: number): Promise<number> {
  let done = 0;
  while (done < length) {
    const { bytesRead } = await fh.read(buf, done, length - done, position + done);
    if (bytesRead === 0) break;
    done += bytesRead;
  }
  return done;
}

export interface EncryptResult {
  size: bigint;
  encryptedSize: bigint;
  chunkSize: number;
  sha256Plain: string;
  sha256Encrypted: string;
}

export type Progress = (done: bigint, total: bigint) => void;

/** Chiffre `src` vers `dst` (écrit dans un fichier temporaire, renommé à la fin). */
export async function encryptFile(src: string, dst: string, key: Buffer, opts: { chunkSize?: number; onProgress?: Progress } = {}): Promise<EncryptResult> {
  assertKey(key);
  const chunkSize = opts.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const tmp = `${dst}.part`;
  const input = await open(src, "r");
  const output = await open(tmp, "w");
  try {
    const plainSize = BigInt((await input.stat()).size);
    const header = parseHeader(buildHeader(chunkSize, plainSize));
    const hp = createHash("sha256");
    const he = createHash("sha256");
    await output.write(header.raw);
    he.update(header.raw);
    const n = chunkCount(plainSize, chunkSize);
    const buf = Buffer.alloc(chunkSize);
    let pos = 0;
    for (let i = 0; i < n; i++) {
      const want = i < n - 1 ? chunkSize : Number(plainSize - BigInt(pos));
      const got = await readFully(input, buf, want, pos);
      if (got !== want) throw new PackageFormatError("file_changed_during_encryption");
      const plain = buf.subarray(0, got);
      hp.update(plain);
      const sealed = encryptChunk(key, header, i, plain, i === n - 1);
      await output.write(sealed);
      he.update(sealed);
      pos += got;
      opts.onProgress?.(BigInt(pos), plainSize);
    }
    await output.close();
    await input.close();
    await rename(tmp, dst);
    return { size: plainSize, encryptedSize: encryptedSizeOf(plainSize, chunkSize), chunkSize, sha256Plain: hp.digest("hex"), sha256Encrypted: he.digest("hex") };
  } catch (e) {
    await output.close().catch(() => undefined);
    await input.close().catch(() => undefined);
    await rm(tmp, { force: true });
    throw e;
  }
}

/**
 * Déchiffre `src` vers `dst`. Chaque bloc est authentifié ; l'empreinte du contenu en clair est
 * comparée à `expectedSha256Plain` si elle est fournie. Le fichier n'apparaît sous `dst` qu'une fois vérifié.
 */
export async function decryptFile(src: string, dst: string, key: Buffer, opts: { expectedSha256Plain?: string; onProgress?: Progress } = {}): Promise<{ size: bigint; sha256Plain: string }> {
  assertKey(key);
  const tmp = `${dst}.part`;
  const input = await open(src, "r");
  const output = await open(tmp, "w");
  try {
    const headBuf = Buffer.alloc(HEADER_SIZE);
    if ((await readFully(input, headBuf, HEADER_SIZE, 0)) !== HEADER_SIZE) throw new PackageFormatError("not_encrypted_package");
    const header = parseHeader(headBuf);
    const expectedSize = encryptedSizeOf(header.plainSize, header.chunkSize);
    if (BigInt((await input.stat()).size) !== expectedSize) throw new PackageFormatError("size_mismatch");
    const n = chunkCount(header.plainSize, header.chunkSize);
    const buf = Buffer.alloc(header.chunkSize + TAG_SIZE);
    const hp = createHash("sha256");
    let pos = HEADER_SIZE;
    let plainDone = 0n;
    for (let i = 0; i < n; i++) {
      const len = sealedLength(header, i);
      if ((await readFully(input, buf, len, pos)) !== len) throw new PackageFormatError("chunk_truncated");
      const plain = decryptChunk(key, header, i, buf.subarray(0, len), i === n - 1);
      hp.update(plain);
      await output.write(plain);
      pos += len;
      plainDone += BigInt(plain.length);
      opts.onProgress?.(plainDone, header.plainSize);
    }
    const sha256Plain = hp.digest("hex");
    if (opts.expectedSha256Plain && sha256Plain !== opts.expectedSha256Plain) throw new PackageFormatError("plain_hash_mismatch");
    await output.close();
    await input.close();
    await rename(tmp, dst);
    return { size: header.plainSize, sha256Plain };
  } catch (e) {
    await output.close().catch(() => undefined);
    await input.close().catch(() => undefined);
    await rm(tmp, { force: true });
    throw e;
  }
}

/**
 * Déchiffrement en flux, alimenté par morceaux de taille quelconque (téléchargement, lecture disque).
 * Calcule les empreintes du chiffré et du clair ; `onPlain` reçoit chaque bloc déchiffré, dans l'ordre.
 */
export function createStreamDecryptor(key: Buffer, onPlain?: (plain: Buffer, index: number) => void | Promise<void>) {
  assertKey(key);
  const he = createHash("sha256");
  const hp = createHash("sha256");
  let pending = Buffer.alloc(0);
  let header: EncHeader | null = null;
  let index = 0;
  let total = 0n;
  let chunks = 0;

  async function drain() {
    if (!header) {
      if (pending.length < HEADER_SIZE) return;
      header = parseHeader(pending.subarray(0, HEADER_SIZE));
      chunks = chunkCount(header.plainSize, header.chunkSize);
      pending = pending.subarray(HEADER_SIZE);
    }
    while (index < chunks) {
      const len = sealedLength(header, index);
      if (pending.length < len) return;
      const plain = decryptChunk(key, header, index, pending.subarray(0, len), index === chunks - 1);
      pending = pending.subarray(len);
      hp.update(plain);
      await onPlain?.(plain, index);
      index++;
    }
    if (pending.length > 0) throw new PackageFormatError("trailing_data");
  }

  return {
    async push(data: Buffer) {
      he.update(data);
      total += BigInt(data.length);
      pending = pending.length ? Buffer.concat([pending, data]) : Buffer.from(data);
      await drain();
    },
    end() {
      if (!header) throw new PackageFormatError("not_encrypted_package");
      if (index !== chunks || pending.length) throw new PackageFormatError("chunk_truncated");
      return { plainSize: header.plainSize, encryptedSize: total, chunkSize: header.chunkSize, sha256Plain: hp.digest("hex"), sha256Encrypted: he.digest("hex") };
    },
  };
}

export const newContentKey = () => randomBytes(KEY_SIZE);
