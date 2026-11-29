/**
 * Lecture des métadonnées d'un fichier GGUF (format des modèles llama.cpp), en flux :
 * seuls les premiers mégaoctets sont nécessaires. Sert aux contrôles automatiques
 * (le fichier est-il vraiment un modèle ?) et à l'affichage (architecture, quantification…).
 */

export class GgufError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

/** Source séquentielle d'octets : `next()` renvoie le morceau suivant, ou null à la fin. */
export class ByteReader {
  private buf: Buffer = Buffer.alloc(0);
  private ended = false;
  consumed = 0;
  constructor(private readonly next: () => Promise<Buffer | null>) {}

  private async fill(n: number) {
    while (this.buf.length < n && !this.ended) {
      const chunk = await this.next();
      if (!chunk) this.ended = true;
      else this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    }
    if (this.buf.length < n) throw new GgufError("gguf_truncated");
  }

  async read(n: number): Promise<Buffer> {
    await this.fill(n);
    const out = this.buf.subarray(0, n);
    this.buf = this.buf.subarray(n);
    this.consumed += n;
    return out;
  }

  async skip(n: number) {
    let left = n;
    while (left > 0) {
      const step = Math.min(left, 1 << 20);
      await this.read(step);
      left -= step;
    }
  }
}

export const MAX_GGUF_METADATA_BYTES = 256 * 1024 * 1024;

enum T {
  UINT8 = 0, INT8 = 1, UINT16 = 2, INT16 = 3, UINT32 = 4, INT32 = 5, FLOAT32 = 6, BOOL = 7,
  STRING = 8, ARRAY = 9, UINT64 = 10, INT64 = 11, FLOAT64 = 12,
}
const SIZES: Partial<Record<T, number>> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };

export type GgufValue = string | number | boolean | bigint | { arrayOf: number; length: number };

export interface GgufInfo {
  version: number;
  tensorCount: number;
  metadata: Record<string, GgufValue>;
}

const MAX_KEPT_STRING = 64 * 1024;

async function readString(r: ByteReader, keep: boolean): Promise<string | null> {
  const len = (await r.read(8)).readBigUInt64LE();
  if (len > BigInt(MAX_GGUF_METADATA_BYTES)) throw new GgufError("gguf_string_too_long");
  const n = Number(len);
  if (!keep || n > MAX_KEPT_STRING) {
    await r.skip(n);
    return null;
  }
  return (await r.read(n)).toString("utf8");
}

async function readScalar(r: ByteReader, type: T): Promise<string | number | boolean | bigint> {
  const size = SIZES[type];
  if (size === undefined) throw new GgufError("gguf_type_invalid");
  const b = await r.read(size);
  switch (type) {
    case T.UINT8: return b.readUInt8();
    case T.INT8: return b.readInt8();
    case T.UINT16: return b.readUInt16LE();
    case T.INT16: return b.readInt16LE();
    case T.UINT32: return b.readUInt32LE();
    case T.INT32: return b.readInt32LE();
    case T.FLOAT32: return b.readFloatLE();
    case T.BOOL: return b.readUInt8() !== 0;
    case T.UINT64: return b.readBigUInt64LE();
    case T.INT64: return b.readBigInt64LE();
    case T.FLOAT64: return b.readDoubleLE();
    default: throw new GgufError("gguf_type_invalid");
  }
}

/** Lit l'en-tête et toutes les métadonnées (les longs tableaux, comme le vocabulaire, sont seulement comptés). */
export async function readGguf(r: ByteReader): Promise<GgufInfo> {
  const magic = await r.read(4);
  if (magic.toString("ascii") !== "GGUF") throw new GgufError("not_gguf");
  const version = (await r.read(4)).readUInt32LE();
  if (version < 2 || version > 3) throw new GgufError("gguf_version_unsupported");
  const tensorCount = (await r.read(8)).readBigUInt64LE();
  const kvCount = (await r.read(8)).readBigUInt64LE();
  if (kvCount > 100_000n || tensorCount > 1_000_000n) throw new GgufError("gguf_header_invalid");
  const metadata: Record<string, GgufValue> = {};
  for (let i = 0n; i < kvCount; i++) {
    const key = await readString(r, true);
    if (key === null) throw new GgufError("gguf_key_invalid");
    const type = (await r.read(4)).readUInt32LE() as T;
    if (type === T.STRING) {
      const v = await readString(r, true);
      if (v !== null) metadata[key] = v;
    } else if (type === T.ARRAY) {
      const elem = (await r.read(4)).readUInt32LE() as T;
      const count = (await r.read(8)).readBigUInt64LE();
      if (count > 100_000_000n) throw new GgufError("gguf_array_too_long");
      if (elem === T.STRING) for (let j = 0n; j < count; j++) await readString(r, false);
      else if (elem === T.ARRAY) throw new GgufError("gguf_nested_array_unsupported");
      else {
        const size = SIZES[elem];
        if (size === undefined) throw new GgufError("gguf_type_invalid");
        await r.skip(size * Number(count));
      }
      metadata[key] = { arrayOf: elem, length: Number(count) };
    } else {
      metadata[key] = await readScalar(r, type);
    }
    if (r.consumed > MAX_GGUF_METADATA_BYTES) throw new GgufError("gguf_metadata_too_large");
  }
  return { version, tensorCount: Number(tensorCount), metadata };
}

/** Types de quantification (general.file_type de llama.cpp). */
const FILE_TYPES: Record<number, string> = {
  0: "F32", 1: "F16", 2: "Q4_0", 3: "Q4_1", 7: "Q8_0", 8: "Q5_0", 9: "Q5_1", 10: "Q2_K", 11: "Q3_K_S", 12: "Q3_K_M",
  13: "Q3_K_L", 14: "Q4_K_S", 15: "Q4_K_M", 16: "Q5_K_S", 17: "Q5_K_M", 18: "Q6_K", 19: "IQ2_XXS", 20: "IQ2_XS",
  21: "Q2_K_S", 22: "IQ3_XS", 23: "IQ3_XXS", 24: "IQ1_S", 25: "IQ4_NL", 26: "IQ3_S", 27: "IQ3_M", 28: "IQ2_S",
  29: "IQ2_M", 30: "IQ4_XS", 31: "IQ1_M", 32: "BF16", 36: "TQ1_0", 37: "TQ2_0", 38: "MXFP4",
};

export interface ModelSummary {
  format: "gguf";
  ggufVersion: number;
  architecture: string | null;
  name: string | null;
  sizeLabel: string | null;
  quantization: string | null;
  contextLength: number | null;
  layers: number | null;
  embeddingLength: number | null;
  vocabSize: number | null;
  tensorCount: number;
  hasChatTemplate: boolean;
  /** Licence et modèle de base inscrits dans le fichier (souvent présents dans les GGUF de Hugging Face). */
  license?: string | null;
  baseModel?: string | null;
}

const num = (v: GgufValue | undefined) => (typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : null);
const str = (v: GgufValue | undefined) => (typeof v === "string" ? v : null);

export function summarize(info: GgufInfo): ModelSummary {
  const m = info.metadata;
  const arch = str(m["general.architecture"]);
  const ft = num(m["general.file_type"]);
  const tokens = m["tokenizer.ggml.tokens"];
  return {
    format: "gguf",
    ggufVersion: info.version,
    architecture: arch,
    name: str(m["general.name"]),
    sizeLabel: str(m["general.size_label"]),
    quantization: ft === null ? null : (FILE_TYPES[ft] ?? `type ${ft}`),
    contextLength: arch ? num(m[`${arch}.context_length`]) : null,
    layers: arch ? num(m[`${arch}.block_count`]) : null,
    embeddingLength: arch ? num(m[`${arch}.embedding_length`]) : null,
    vocabSize: tokens && typeof tokens === "object" && "length" in tokens ? tokens.length : null,
    tensorCount: info.tensorCount,
    hasChatTemplate: typeof m["tokenizer.chat_template"] === "string",
    license: str(m["general.license"]),
    baseModel: str(m["general.base_model.0.name"]),
  };
}

/* ─── Écriture minimale (tests, exemples) ──────────────────────────── */

/** Construit un petit en-tête GGUF valide (pour les tests). */
export function buildGgufHeader(kv: Record<string, string | number | string[]>, tensorCount = 1): Buffer {
  const parts: Buffer[] = [Buffer.from("GGUF", "ascii")];
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const u64 = (n: number | bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
  const s = (v: string) => { const b = Buffer.from(v, "utf8"); return Buffer.concat([u64(b.length), b]); };
  parts.push(u32(3), u64(tensorCount), u64(Object.keys(kv).length));
  for (const [k, v] of Object.entries(kv)) {
    parts.push(s(k));
    if (typeof v === "string") parts.push(u32(T.STRING), s(v));
    else if (typeof v === "number") parts.push(u32(T.UINT32), u32(v));
    else parts.push(u32(T.ARRAY), u32(T.STRING), u64(v.length), ...v.map(s));
  }
  return Buffer.concat(parts);
}
