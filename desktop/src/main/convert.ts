import { open, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";

const SUPPORTED = new Set(["LlamaForCausalLM", "MistralForCausalLM"]);
const ALIGN = 32;

export interface HfConfig {
  architectures?: string[];
  hidden_size: number;
  num_hidden_layers: number;
  num_attention_heads: number;
  num_key_value_heads?: number;
  intermediate_size: number;
  rms_norm_eps?: number;
  rope_theta?: number;
  max_position_embeddings?: number;
  vocab_size: number;
  bos_token_id?: number;
  eos_token_id?: number | number[];
  pad_token_id?: number;
  tie_word_embeddings?: boolean;
  rope_scaling?: { type?: string; rope_type?: string; factor?: number } | null;
  attention_bias?: boolean;
}

export const archSupported = (cfg: Pick<HfConfig, "architectures">) => (cfg.architectures ?? []).some((a) => SUPPORTED.has(a));

function readVarint(b: Buffer, pos: number): [number, number] {
  let result = 0;
  let shift = 0;
  for (;;) {
    const byte = b[pos++]!;
    result += (byte & 0x7f) * 2 ** shift;
    if (!(byte & 0x80)) return [result, pos];
    shift += 7;
    if (shift > 63) throw new Error("convert_tokenizer");
  }
}

function skipField(b: Buffer, pos: number, wire: number): number {
  if (wire === 0) return readVarint(b, pos)[1];
  if (wire === 1) return pos + 8;
  if (wire === 5) return pos + 4;
  if (wire === 2) {
    const [len, p] = readVarint(b, pos);
    return p + len;
  }
  throw new Error("convert_tokenizer");
}

export function parseSentencePiece(buf: Buffer) {
  const pieces: { piece: string; score: number; type: number }[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const [key, p] = readVarint(buf, pos);
    pos = p;
    const field = Math.floor(key / 8);
    const wire = key & 7;
    if (field === 1 && wire === 2) {
      const [len, start] = readVarint(buf, pos);
      const end = start + len;
      let q = start;
      let piece = "";
      let score = 0;
      let type = 1;
      while (q < end) {
        const [k, q2] = readVarint(buf, q);
        q = q2;
        const f = Math.floor(k / 8);
        const w = k & 7;
        if (f === 1 && w === 2) {
          const [l, s] = readVarint(buf, q);
          piece = buf.subarray(s, s + l).toString("utf8");
          q = s + l;
        } else if (f === 2 && w === 5) {
          score = buf.readFloatLE(q);
          q += 4;
        } else if (f === 3 && w === 0) {
          [type, q] = readVarint(buf, q);
        } else q = skipField(buf, q, w);
      }
      pieces.push({ piece, score, type });
      pos = end;
    } else pos = skipField(buf, pos, wire);
  }
  if (!pieces.length) throw new Error("convert_tokenizer");
  return pieces;
}

interface StTensor { name: string; dtype: string; shape: number[]; file: string; start: number; end: number }

async function readSafetensorsHeader(file: string): Promise<StTensor[]> {
  const fh = await open(file, "r");
  try {
    const lenBuf = Buffer.alloc(8);
    await fh.read(lenBuf, 0, 8, 0);
    const len = Number(lenBuf.readBigUInt64LE(0));
    if (len <= 0 || len > 100 * 2 ** 20) throw new Error("convert_weights");
    const h = Buffer.alloc(len);
    await fh.read(h, 0, len, 8);
    const json = JSON.parse(h.toString("utf8")) as Record<string, { dtype: string; shape: number[]; data_offsets: [number, number] }>;
    const base = 8 + len;
    return Object.entries(json)
      .filter(([k]) => k !== "__metadata__")
      .map(([name, v]) => ({ name, dtype: v.dtype, shape: v.shape, file, start: base + v.data_offsets[0], end: base + v.data_offsets[1] }));
  } finally {
    await fh.close();
  }
}

function mapName(name: string): { out: string; permute: "q" | "k" | null } | null {
  if (name.endsWith("rotary_emb.inv_freq")) return null;
  const fixed: Record<string, string> = { "model.embed_tokens.weight": "token_embd.weight", "model.norm.weight": "output_norm.weight", "lm_head.weight": "output.weight" };
  if (fixed[name]) return { out: fixed[name], permute: null };
  const m = /^model\.layers\.(\d+)\.(.+)\.weight$/.exec(name);
  if (!m) throw new Error(`convert_tensor:${name}`);
  const parts: Record<string, [string, "q" | "k" | null]> = {
    input_layernorm: ["attn_norm", null],
    "self_attn.q_proj": ["attn_q", "q"],
    "self_attn.k_proj": ["attn_k", "k"],
    "self_attn.v_proj": ["attn_v", null],
    "self_attn.o_proj": ["attn_output", null],
    post_attention_layernorm: ["ffn_norm", null],
    "mlp.gate_proj": ["ffn_gate", null],
    "mlp.up_proj": ["ffn_up", null],
    "mlp.down_proj": ["ffn_down", null],
  };
  const p = parts[m[2]!];
  if (!p) throw new Error(`convert_tensor:${name}`);
  return { out: `blk.${m[1]}.${p[0]}.weight`, permute: p[1] };
}

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function halfFromBits(x: number): number {
  const sign = (x >>> 16) & 0x8000;
  const exp = (x >>> 23) & 0xff;
  let mant = x & 0x7fffff;
  if (exp === 0xff) return sign | 0x7c00 | (mant ? 0x200 : 0);
  const e = exp - 127 + 15;
  if (e >= 0x1f) return sign | 0x7c00;
  if (e <= 0) {
    if (e < -10) return sign;
    mant |= 0x800000;
    const shift = 14 - e;
    let half = mant >>> shift;
    const rem = mant & ((1 << shift) - 1);
    const halfway = 1 << (shift - 1);
    if (rem > halfway || (rem === halfway && half & 1)) half++;
    return sign | half;
  }
  let half = sign | (e << 10) | (mant >>> 13);
  const rem = mant & 0x1fff;
  if (rem > 0x1000 || (rem === 0x1000 && half & 1)) half++;
  return half;
}
function halfToFloat(h: number): number {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >>> 10) & 0x1f;
  const m = h & 0x3ff;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 0x1f) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}

function toOutput(raw: Buffer, dtype: string, outF16: boolean): Buffer {
  const n = dtype === "F32" ? raw.length / 4 : raw.length / 2;
  if (dtype === "F16" && outF16) return Buffer.from(raw);
  if (outF16) {
    const out = new Uint16Array(n);
    if (dtype === "F32") {
      const src = new Uint32Array(raw.buffer, raw.byteOffset, n);
      for (let i = 0; i < n; i++) out[i] = halfFromBits(src[i]!);
    } else if (dtype === "BF16") {
      const src = new Uint16Array(raw.buffer, raw.byteOffset, n);
      for (let i = 0; i < n; i++) out[i] = halfFromBits(src[i]! << 16);
    } else throw new Error(`convert_dtype:${dtype}`);
    return Buffer.from(out.buffer);
  }
  const out = new Float32Array(n);
  if (dtype === "F32") return Buffer.from(raw);
  if (dtype === "F16") {
    const src = new Uint16Array(raw.buffer, raw.byteOffset, n);
    for (let i = 0; i < n; i++) out[i] = halfToFloat(src[i]!);
  } else if (dtype === "BF16") {
    const src = new Uint16Array(raw.buffer, raw.byteOffset, n);
    for (let i = 0; i < n; i++) {
      u32[0] = src[i]! << 16;
      out[i] = f32[0]!;
    }
  } else throw new Error(`convert_dtype:${dtype}`);
  return Buffer.from(out.buffer);
}

function permuteRows(data: Buffer, rows: number, rowBytes: number, heads: number): Buffer {
  const out = Buffer.alloc(data.length);
  const perHead = rows / heads;
  const half = perHead / 2;
  if (!Number.isInteger(half)) throw new Error("convert_shape");
  for (let h = 0; h < heads; h++) {
    for (let i = 0; i < half; i++) {
      for (let j = 0; j < 2; j++) {
        const dst = h * perHead + i * 2 + j;
        const src = h * perHead + j * half + i;
        data.copy(out, dst * rowBytes, src * rowBytes, (src + 1) * rowBytes);
      }
    }
  }
  return out;
}

class Writer {
  parts: Buffer[] = [];
  u32(v: number) {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0);
    this.parts.push(b);
  }
  i32(v: number) {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v);
    this.parts.push(b);
  }
  u64(v: number) {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(v));
    this.parts.push(b);
  }
  f32(v: number) {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v);
    this.parts.push(b);
  }
  str(s: string) {
    const b = Buffer.from(s, "utf8");
    this.u64(b.length);
    this.parts.push(b);
  }
  get length() {
    return this.parts.reduce((n, p) => n + p.length, 0);
  }
  buffer() {
    return Buffer.concat(this.parts);
  }
}

type Kv = [string, "u32" | "f32" | "str" | "bool" | "astr" | "af32" | "ai32", unknown];

function writeKv(w: Writer, [key, type, value]: Kv) {
  w.str(key);
  if (type === "u32") (w.u32(4), w.u32(value as number));
  else if (type === "f32") (w.u32(6), w.f32(value as number));
  else if (type === "bool") {
    w.u32(7);
    w.parts.push(Buffer.from([value ? 1 : 0]));
  } else if (type === "str") (w.u32(8), w.str(value as string));
  else {
    const arr = value as unknown[];
    w.u32(9);
    if (type === "astr") {
      w.u32(8);
      w.u64(arr.length);
      for (const s of arr) w.str(s as string);
    } else if (type === "af32") {
      w.u32(6);
      w.u64(arr.length);
      for (const s of arr) w.f32(s as number);
    } else {
      w.u32(5);
      w.u64(arr.length);
      for (const s of arr) w.i32(s as number);
    }
  }
}

export interface ConvertProgress { done: number; total: number }

export async function convertToGguf(dir: string, outFile: string, opts: { name: string; license?: string | null; tokenizerDir?: string; prompt?: { before: string; after: string } | null; onProgress?: (p: ConvertProgress) => void; signal?: AbortSignal }) {
  const cfg = JSON.parse(await readFile(path.join(dir, "config.json"), "utf8")) as HfConfig;
  if (!archSupported(cfg)) throw new Error(`convert_arch:${(cfg.architectures ?? ["?"])[0]}`);
  if (cfg.attention_bias) throw new Error("convert_arch:bias");
  const tokDir = opts.tokenizerDir ?? dir;
  const spPath = path.join(tokDir, "tokenizer.model");
  const sp = await readFile(spPath).catch(() => null);
  if (!sp) throw new Error("convert_tokenizer");
  const pieces = parseSentencePiece(sp);
  const tokCfg = JSON.parse(await readFile(path.join(tokDir, "tokenizer_config.json"), "utf8").catch(() => "{}")) as { add_bos_token?: boolean; add_eos_token?: boolean; chat_template?: unknown };

  const files = (await readdir(dir)).filter((f) => f.endsWith(".safetensors")).map((f) => path.join(dir, f));
  if (!files.length) throw new Error("convert_weights");
  const all = (await Promise.all(files.map(readSafetensorsHeader))).flat();
  const heads = cfg.num_attention_heads;
  const kvHeads = cfg.num_key_value_heads ?? heads;
  const plan = all
    .map((t) => ({ t, m: mapName(t.name) }))
    .filter((x): x is { t: StTensor; m: { out: string; permute: "q" | "k" | null } } => x.m !== null)
    .map(({ t, m }) => {
      const outF16 = t.shape.length > 1;
      const elems = t.shape.reduce((a, b) => a * b, 1);
      return { t, out: m.out, permute: m.permute, outF16, bytes: elems * (outF16 ? 2 : 4) };
    })
    .sort((a, b) => (a.out < b.out ? -1 : 1));
  if (!plan.some((p) => p.out === "token_embd.weight")) throw new Error("convert_weights");

  const tokens = pieces.map((p) => p.piece);
  const scores = pieces.map((p) => p.score);
  const types = pieces.map((p) => p.type || 1);
  for (let i = tokens.length; i < cfg.vocab_size; i++) {
    tokens.push(`[PAD${i}]`);
    scores.push(-1000);
    types.push(5);
  }
  const eos = Array.isArray(cfg.eos_token_id) ? cfg.eos_token_id[0] : cfg.eos_token_id;
  const kvs: Kv[] = [
    ["general.architecture", "str", "llama"],
    ["general.name", "str", opts.name.slice(0, 120)],
    ["general.file_type", "u32", 1],
    ...(opts.license ? ([["general.license", "str", opts.license]] as Kv[]) : []),
    ["llama.context_length", "u32", cfg.max_position_embeddings ?? 2048],
    ["llama.embedding_length", "u32", cfg.hidden_size],
    ["llama.block_count", "u32", cfg.num_hidden_layers],
    ["llama.feed_forward_length", "u32", cfg.intermediate_size],
    ["llama.rope.dimension_count", "u32", cfg.hidden_size / heads],
    ["llama.attention.head_count", "u32", heads],
    ["llama.attention.head_count_kv", "u32", kvHeads],
    ["llama.attention.layer_norm_rms_epsilon", "f32", cfg.rms_norm_eps ?? 1e-5],
    ["llama.rope.freq_base", "f32", cfg.rope_theta ?? 10000],
    ["llama.vocab_size", "u32", tokens.length],
    ...((cfg.rope_scaling && (cfg.rope_scaling.type ?? cfg.rope_scaling.rope_type) === "linear" && cfg.rope_scaling.factor
      ? [["llama.rope.scaling.type", "str", "linear"], ["llama.rope.scaling.factor", "f32", cfg.rope_scaling.factor]]
      : []) as Kv[]),
    ["tokenizer.ggml.model", "str", "llama"],
    ["tokenizer.ggml.tokens", "astr", tokens],
    ["tokenizer.ggml.scores", "af32", scores],
    ["tokenizer.ggml.token_type", "ai32", types],
    ["tokenizer.ggml.bos_token_id", "u32", cfg.bos_token_id ?? 1],
    ["tokenizer.ggml.eos_token_id", "u32", eos ?? 2],
    ["tokenizer.ggml.unknown_token_id", "u32", Math.max(0, types.indexOf(2))],
    ...(cfg.pad_token_id != null ? ([["tokenizer.ggml.padding_token_id", "u32", cfg.pad_token_id]] as Kv[]) : []),
    ["tokenizer.ggml.add_bos_token", "bool", tokCfg.add_bos_token ?? true],
    ["tokenizer.ggml.add_eos_token", "bool", tokCfg.add_eos_token ?? false],
    ...(typeof tokCfg.chat_template === "string"
      ? ([["tokenizer.chat_template", "str", tokCfg.chat_template]] as Kv[])
      : opts.prompt
        ? ([["aireveal.prompt.before", "str", opts.prompt.before], ["aireveal.prompt.after", "str", opts.prompt.after]] as Kv[])
        : []),
    ["general.alignment", "u32", ALIGN],
  ];

  const w = new Writer();
  w.parts.push(Buffer.from("GGUF", "ascii"));
  w.u32(3);
  w.u64(plan.length);
  w.u64(kvs.length);
  for (const kv of kvs) writeKv(w, kv);
  let offset = 0;
  const offsets: number[] = [];
  for (const p of plan) {
    w.str(p.out);
    const dims = [...p.t.shape].reverse();
    w.u32(dims.length);
    for (const d of dims) w.u64(d);
    w.u32(p.outF16 ? 1 : 0);
    w.u64(offset);
    offsets.push(offset);
    offset += p.bytes;
    offset += (ALIGN - (offset % ALIGN)) % ALIGN;
  }
  const headerLen = w.length;
  const pad = (ALIGN - (headerLen % ALIGN)) % ALIGN;
  w.parts.push(Buffer.alloc(pad));

  const out = await open(`${outFile}.part`, "w");
  const handles = new Map<string, Awaited<ReturnType<typeof open>>>();
  try {
    await out.write(w.buffer());
    let pos = 0;
    let done = 0;
    for (let i = 0; i < plan.length; i++) {
      if (opts.signal?.aborted) throw new Error("canceled");
      const p = plan[i]!;
      if (pos < offsets[i]!) {
        await out.write(Buffer.alloc(offsets[i]! - pos));
        pos = offsets[i]!;
      }
      let fh = handles.get(p.t.file);
      if (!fh) {
        fh = await open(p.t.file, "r");
        handles.set(p.t.file, fh);
      }
      const raw = Buffer.alloc(p.t.end - p.t.start);
      let got = 0;
      while (got < raw.length) {
        const { bytesRead } = await fh.read(raw, got, raw.length - got, p.t.start + got);
        if (!bytesRead) throw new Error("convert_weights");
        got += bytesRead;
      }
      let data = toOutput(raw, p.t.dtype, p.outF16);
      if (p.permute) {
        const rows = p.t.shape[0]!;
        data = permuteRows(data, rows, data.length / rows, p.permute === "q" ? heads : kvHeads);
      }
      if (data.length !== p.bytes) throw new Error("convert_shape");
      await out.write(data);
      pos += data.length;
      done++;
      opts.onProgress?.({ done, total: plan.length });
      await new Promise((r) => setImmediate(r));
    }
  } catch (e) {
    await out.close().catch(() => undefined);
    await rm(`${outFile}.part`, { force: true });
    throw e;
  } finally {
    for (const h of handles.values()) await h.close().catch(() => undefined);
  }
  await out.close();
  const { rename } = await import("node:fs/promises");
  await rename(`${outFile}.part`, outFile);
  return { size: (await stat(outFile)).size, tensors: plan.length };
}
