// Minuscule modèle GGUF « llama » complet (≈ 200 Ko), généré à la volée pour les tests :
// vrai tokeniseur SentencePiece (avec octets de repli), vrai modèle de conversation (ChatML),
// poids pseudo-aléatoires déterministes. llama.cpp le charge et génère du texte (sans aucun sens).
// Aucune donnée tierce : pas de licence de modèle à respecter.
//
// Variantes pour tester la vérification : { corrupt: "nan" } (valeur invalide dans un tenseur),
// { corrupt: "truncated" } (fichier tronqué), { chatTemplate: false }, { license: "cc-by-nc-4.0" }.

const T = { UINT32: 4, INT32: 5, FLOAT32: 6, BOOL: 7, STRING: 8, ARRAY: 9 };

function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }
function i32(n) { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; }
function f32(n) { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; }
function u64(n) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; }
function str(s) { const b = Buffer.from(s, "utf8"); return Buffer.concat([u64(b.length), b]); }

function kvEntry(key, type, value) {
  const parts = [str(key), u32(type)];
  if (type === T.STRING) parts.push(str(value));
  else if (type === T.UINT32) parts.push(u32(value));
  else if (type === T.INT32) parts.push(i32(value));
  else if (type === T.FLOAT32) parts.push(f32(value));
  else if (type === T.BOOL) parts.push(Buffer.from([value ? 1 : 0]));
  else throw new Error(`type ${type}`);
  return Buffer.concat(parts);
}
function kvArray(key, itemType, values) {
  const enc = itemType === T.STRING ? str : itemType === T.FLOAT32 ? f32 : i32;
  return Buffer.concat([str(key), u32(T.ARRAY), u32(itemType), u64(values.length), ...values.map(enc)]);
}

/** Vocabulaire SentencePiece : spéciaux, 256 octets de repli, caractères et débuts de mots courants. */
function vocabulary() {
  const tokens = [];
  const types = [];
  const scores = [];
  const add = (t, type, score = 0) => { tokens.push(t); types.push(type); scores.push(score); };
  add("<unk>", 2);
  add("<s>", 3);
  add("</s>", 3);
  for (let i = 0; i < 256; i++) add(`<0x${i.toString(16).toUpperCase().padStart(2, "0")}>`, 6);
  add("<|im_start|>", 3);
  add("<|im_end|>", 3);
  const pieces = ["▁"];
  const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,!?;:'-()éèàçù";
  for (const c of letters) pieces.push(c);
  for (const c of "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ") pieces.push(`▁${c}`);
  for (const w of ["▁le", "▁la", "▁de", "▁et", "▁un", "▁une", "▁est", "▁the", "▁and", "▁is", "▁to", "▁Bonjour", "▁Hello", "▁test", "user", "assistant", "system"]) pieces.push(w);
  pieces.forEach((p, i) => add(p, 1, -(i + 1) / 100));
  return { tokens, types, scores, imStart: 259, imEnd: 260 };
}

/** Générateur pseudo-aléatoire déterministe (poids identiques d'un test à l'autre). */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

export function buildTinyModel(opts = {}) {
  const { tokens, types, scores, imEnd } = vocabulary();
  const V = tokens.length;
  const E = 32; // dimension
  const H = 2; // têtes d'attention
  const FF = 64;
  const L = 2; // couches
  const CTX = 512;

  const kv = [
    kvEntry("general.architecture", T.STRING, "llama"),
    kvEntry("general.name", T.STRING, opts.name ?? "Tiny test model"),
    kvEntry("general.file_type", T.UINT32, 0),
    kvEntry("general.alignment", T.UINT32, 32),
    kvEntry("llama.context_length", T.UINT32, CTX),
    kvEntry("llama.embedding_length", T.UINT32, E),
    kvEntry("llama.block_count", T.UINT32, L),
    kvEntry("llama.feed_forward_length", T.UINT32, FF),
    kvEntry("llama.attention.head_count", T.UINT32, H),
    kvEntry("llama.attention.head_count_kv", T.UINT32, H),
    kvEntry("llama.attention.layer_norm_rms_epsilon", T.FLOAT32, 1e-5),
    kvEntry("llama.rope.dimension_count", T.UINT32, E / H),
    kvEntry("llama.rope.freq_base", T.FLOAT32, 10000),
    kvEntry("llama.vocab_size", T.UINT32, V),
    kvEntry("tokenizer.ggml.model", T.STRING, "llama"),
    kvArray("tokenizer.ggml.tokens", T.STRING, tokens),
    kvArray("tokenizer.ggml.scores", T.FLOAT32, scores),
    kvArray("tokenizer.ggml.token_type", T.INT32, types),
    kvEntry("tokenizer.ggml.bos_token_id", T.UINT32, 1),
    kvEntry("tokenizer.ggml.eos_token_id", T.UINT32, imEnd),
    kvEntry("tokenizer.ggml.unknown_token_id", T.UINT32, 0),
    kvEntry("tokenizer.ggml.add_bos_token", T.BOOL, false),
  ];
  if (opts.license !== null) kv.push(kvEntry("general.license", T.STRING, opts.license ?? "mit"));
  if (opts.chatTemplate !== false) {
    kv.push(kvEntry("tokenizer.chat_template", T.STRING,
      "{% for message in messages %}{{'<|im_start|>' + message['role'] + '\\n' + message['content'] + '<|im_end|>' + '\\n'}}{% endfor %}{% if add_generation_prompt %}{{ '<|im_start|>assistant\\n' }}{% endif %}"));
  }

  // Tenseurs (float32), dimensions dans l'ordre GGUF (ne0 = dimension la plus rapide).
  const tensors = [["token_embd.weight", [E, V]], ["output_norm.weight", [E]], ["output.weight", [E, V]]];
  for (let i = 0; i < L; i++) {
    tensors.push(
      [`blk.${i}.attn_norm.weight`, [E]], [`blk.${i}.attn_q.weight`, [E, E]], [`blk.${i}.attn_k.weight`, [E, E]],
      [`blk.${i}.attn_v.weight`, [E, E]], [`blk.${i}.attn_output.weight`, [E, E]], [`blk.${i}.ffn_norm.weight`, [E]],
      [`blk.${i}.ffn_gate.weight`, [E, FF]], [`blk.${i}.ffn_down.weight`, [FF, E]], [`blk.${i}.ffn_up.weight`, [E, FF]],
    );
  }
  const ALIGN = 32;
  const pad = (n) => (ALIGN - (n % ALIGN)) % ALIGN;
  const rand = rng(opts.seed ?? 42);
  const infos = [];
  const datas = [];
  let offset = 0;
  // Les jetons d'octets et spéciaux ont une sortie nulle : le modèle (choix glouton) ne produit
  // que des caractères et des mots du vocabulaire, donc un texte lisible (sans aucun sens).
  const readableFrom = 261;
  for (const [name, dims] of tensors) {
    const count = dims.reduce((a, b) => a * b, 1);
    const data = Buffer.alloc(count * 4);
    const isNorm = name.includes("norm");
    for (let j = 0; j < count; j++) {
      const muted = name === "output.weight" && Math.floor(j / E) < readableFrom;
      data.writeFloatLE(isNorm ? 1 : muted ? 0 : (rand() - 0.5) * (name === "output.weight" ? 2 : 0.08), j * 4);
    }
    if (opts.corrupt === "nan" && name === "blk.1.ffn_up.weight") data.writeFloatLE(Number.NaN, 12);
    infos.push(Buffer.concat([str(name), u32(dims.length), ...dims.map((d) => u64(d)), u32(0), u64(offset)]));
    datas.push(data, Buffer.alloc(pad(data.length)));
    offset += data.length + pad(data.length);
  }
  const head = Buffer.concat([Buffer.from("GGUF", "ascii"), u32(3), u64(tensors.length), u64(kv.length), ...kv, ...infos]);
  const file = Buffer.concat([head, Buffer.alloc(pad(head.length)), ...datas]);
  return opts.corrupt === "truncated" ? file.subarray(0, file.length - 4096) : file;
}
