import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, statfs } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ConvertPlan, Generation, Prefill, Source } from "../shared/ipc";
import { archSupported, convertToGguf, type HfConfig } from "./convert";
import { materialize, type FileSource } from "../../../src/lib/packages/source";
import { gpuInfo, ramGb } from "./engine-llama";
import { addGeneratedModel, readMeta } from "./personal";
import * as store from "./store";

const UA = { "user-agent": "aimarket-desktop" };
const REPO = /^[\w.-]{1,96}\/[\w.-]{1,96}$/;
const plans = new Map<string, ConvertPlan & { localDir: string | null; tokenizerDir: string | null; files: HfEntry[]; tokenizerFiles: HfEntry[]; prompt?: { before: string; after: string } }>();

export function promptFor(t: { before: string; after: string } | null) {
  const clean = (x: string) => x.replace(/[{}%#]/g, "").replace(/\\n/g, "\n");
  return t ? { before: clean(t.before), after: clean(t.after) } : { before: "Question: ", after: " Answer:" };
}
const jobs = new Map<string, AbortController>();

interface HfEntry { path: string; size: number; sha256: string | null; repo: string }

async function hfJson<T>(url: string): Promise<{ status: number; data: T | null }> {
  const res = await fetch(url, { headers: { ...UA, accept: "application/json" } }).catch(() => null);
  if (!res) return { status: 0, data: null };
  if (!res.ok) return { status: res.status, data: null };
  return { status: 200, data: (await res.json().catch(() => null)) as T | null };
}

async function hfTree(repo: string) {
  const r = await hfJson<{ type: string; path: string; size: number; lfs?: { oid: string; size: number } }[]>(`https://huggingface.co/api/models/${repo}/tree/main?recursive=1`);
  if (!r.data) return { status: r.status, files: null };
  return {
    status: 200,
    files: r.data
      .filter((e) => e.type === "file")
      .map((e) => ({ path: e.path, size: e.lfs?.size ?? e.size, sha256: e.lfs?.oid && /^[0-9a-f]{64}$/.test(e.lfs.oid) ? e.lfs.oid : null, repo })),
  };
}

const resolveUrl = (repo: string, file: string) => `https://huggingface.co/${repo}/resolve/main/${file.split("/").map(encodeURIComponent).join("/")}`;

async function hfText(repo: string, file: string) {
  const res = await fetch(resolveUrl(repo, file), { headers: UA }).catch(() => null);
  return res?.ok ? res.text() : null;
}

export async function ggufAlternatives(name: string): Promise<string[]> {
  const q = name.split("/").pop()!.replace(/[-_]?(main|master)$/i, "");
  const r = await hfJson<{ id: string }[]>(`https://huggingface.co/api/models?search=${encodeURIComponent(q)}&filter=gguf&sort=downloads&limit=6`);
  return (r.data ?? []).map((m) => m.id).filter((id) => REPO.test(id)).slice(0, 5);
}

function licenseFrom(text: string | null): string | null {
  if (!text) return null;
  const front = /^---[\s\S]*?\blicense:\s*([\w.-]+)[\s\S]*?---/m.exec(text);
  if (front) return front[1]!.toLowerCase();
  const head = text.slice(0, 400);
  if (/Apache License/i.test(head)) return "apache-2.0";
  if (/MIT License/i.test(head) || /Permission is hereby granted, free of charge/i.test(text.slice(0, 2000))) return "mit";
  if (/GNU AFFERO GENERAL PUBLIC LICENSE/i.test(head)) return "agpl-3.0";
  if (/GNU GENERAL PUBLIC LICENSE/i.test(head)) return /Version 2/i.test(head) ? "gpl-2.0" : "gpl-3.0";
  if (/Attribution-NonCommercial/i.test(head)) return "cc-by-nc-4.0";
  if (/BSD 3-Clause/i.test(head)) return "bsd-3-clause";
  return null;
}

function readmeInfo(md: string | null) {
  if (!md) return { title: null, description: null };
  const body = md.replace(/^---[\s\S]*?---\s*/, "");
  const title = /^#\s+(.+)$/m.exec(body)?.[1]?.replace(/[*_`]/g, "").trim() ?? null;
  const paragraphs = body
    .replace(/<[^>]+>/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)/g, "")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 60 && !/^[#|>`-]/.test(p) && !/^```/.test(p));
  return { title, description: paragraphs.slice(0, 2).join("\n\n").slice(0, 1500) || null };
}

function codeRefs(code: string) {
  const model = [...code.matchAll(/(?:\w*ForCausalLM|AutoModel\w*|pipeline\([^)]*model)\s*(?:\.from_pretrained\(|=)\s*\(?\s*["']([\w.-]+\/[\w.-]+)["']/g)].map((m) => m[1]!);
  const tok = [...code.matchAll(/(?:AutoTokenizer|\w*Tokenizer\w*)\.from_pretrained\(\s*["']([\w.-]+\/[\w.-]+)["']/g)].map((m) => m[1]!);
  const links = [...code.matchAll(/huggingface\.co\/([\w.-]+\/[\w.-]+)/g)].map((m) => m[1]!).filter((r) => !/^(datasets|spaces|docs|blog)\//.test(r));
  const gen: Generation = {};
  const num = (k: string) => {
    const m = new RegExp(`\\b${k}\\s*=\\s*([\\d.]+)`).exec(code);
    return m ? Number(m[1]) : undefined;
  };
  const set = <K extends keyof Generation>(k: K, v: number | undefined) => {
    if (v !== undefined && Number.isFinite(v)) gen[k] = v as Generation[K];
  };
  set("temperature", num("temperature"));
  set("topP", num("top_p"));
  set("topK", num("top_k"));
  set("repeatPenalty", num("repetition_penalty"));
  set("maxTokens", num("max_new_tokens"));
  const tpl = /f["']([^"'\n{}]{0,80})\{(?:prompt|question|input|text|query|instruction|user_input)\}([^"'\n{}]{0,80})["']/.exec(code);
  return { model: model[0] ?? links[0] ?? null, tokenizer: tok[0] ?? null, generation: gen, template: tpl ? { before: tpl[1]!, after: tpl[2]! } : null };
}

async function walkText(root: string) {
  const out: { rel: string; abs: string; size: number }[] = [];
  async function go(dir: string, rel: string, depth: number) {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (e.name.startsWith(".") || ["node_modules", "__pycache__", "venv", ".venv"].includes(e.name)) continue;
      const abs = path.join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory() && depth > 0) await go(abs, r, depth - 1);
      else if (e.isFile()) out.push({ rel: r, abs, size: (await stat(abs)).size });
      if (out.length > 3000) return;
    }
  }
  await go(root, "", 3);
  return out;
}

export function looksLikeProject(files: { rel: string }[]) {
  return files.some((f) => /\.(py|ipynb)$/i.test(f.rel) || /(^|\/)requirements\.txt$/i.test(f.rel)) || (files.some((f) => /(^|\/)config\.json$/.test(f.rel)) && files.some((f) => /\.(safetensors|bin)$/i.test(f.rel)));
}

async function planRemote(repo: string, tokenizerRepo: string | null, base: Omit<ConvertPlan, "id" | "mode" | "repo" | "tokenizerRepo" | "arch" | "sizeBytes" | "problem" | "alternatives">) {
  const tree = await hfTree(repo);
  const common = { ...base, repo, tokenizerRepo, arch: null as string | null, sizeBytes: null as number | null, alternatives: [] as string[] };
  if (!tree.files) return { ...common, mode: "convert" as const, problem: tree.status === 401 || tree.status === 403 ? ("gated" as const) : tree.status === 0 ? ("network" as const) : ("not_found" as const), files: [], tokenizerFiles: [] };
  const ggufs = tree.files.filter((f) => /\.gguf$/i.test(f.path) && !/mmproj/i.test(f.path) && !/-\d{5}-of-\d{5}\.gguf$/i.test(f.path));
  if (ggufs.length) return { ...common, mode: "gguf" as const, problem: null, files: ggufs, tokenizerFiles: [], sizeBytes: Math.min(...ggufs.map((g) => g.size)) };
  const cfgText = await hfText(repo, "config.json");
  const cfg = cfgText ? (JSON.parse(cfgText) as HfConfig) : null;
  const arch = cfg?.architectures?.[0] ?? null;
  const weights = tree.files.filter((f) => /\.safetensors$/i.test(f.path) && !f.path.includes("/"));
  let tokFiles = tree.files.filter((f) => ["tokenizer.model", "tokenizer_config.json"].includes(f.path));
  if (!tokFiles.some((f) => f.path === "tokenizer.model") && tokenizerRepo && tokenizerRepo !== repo) {
    const t = await hfTree(tokenizerRepo);
    tokFiles = (t.files ?? []).filter((f) => ["tokenizer.model", "tokenizer_config.json"].includes(f.path));
  }
  const problem = !cfg ? ("weights" as const) : !archSupported(cfg) || cfg.attention_bias ? ("arch" as const) : !weights.length ? ("weights" as const) : !tokFiles.some((f) => f.path === "tokenizer.model") ? ("tokenizer" as const) : null;
  const files = cfg ? [{ path: "config.json", size: cfgText!.length, sha256: null, repo }, ...weights] : [];
  return {
    ...common,
    mode: "convert" as const,
    arch,
    sizeBytes: weights.reduce((n, w) => n + w.size, 0) || null,
    problem,
    alternatives: problem ? await ggufAlternatives(repo) : [],
    files,
    tokenizerFiles: tokFiles,
  };
}

export async function analyzeProject(folder: string, fromArchive: boolean): Promise<Source> {
  const files = await walkText(folder);
  const textFiles = files.filter((f) => /\.(py|ipynb|md|txt|cfg|toml|ya?ml)$/i.test(f.rel) && f.size < 1_000_000).slice(0, 60);
  let code = "";
  for (const f of textFiles) {
    if (code.length > 3_000_000) break;
    code += `\n${await readFile(f.abs, "utf8").catch(() => "")}`;
  }
  const readme = files.find((f) => /^readme\.md$/i.test(path.basename(f.rel)) && !f.rel.includes("/")) ?? files.find((f) => /^readme\.md$/i.test(path.basename(f.rel)));
  const readmeText = readme ? await readFile(readme.abs, "utf8").catch(() => null) : null;
  const licenseFile = files.find((f) => /^(license|licence|copying)(\.(md|txt))?$/i.test(path.basename(f.rel)));
  const license = licenseFrom(licenseFile ? await readFile(licenseFile.abs, "utf8").catch(() => null) : null) ?? licenseFrom(readmeText);
  const info = readmeInfo(readmeText);
  const refs = codeRefs(code);
  const name = (info.title ?? path.basename(folder).replace(/[-_](main|master)$/i, "")).slice(0, 80);
  const prefill: Prefill = { name, description: info.description, license, generation: refs.generation };
  const id = randomUUID();

  const cfgFile = files.find((f) => path.basename(f.rel) === "config.json");
  const localDir = cfgFile ? path.dirname(cfgFile.abs) : null;
  const localWeights = localDir ? (await readdir(localDir)).filter((f) => f.endsWith(".safetensors")) : [];
  let plan;
  if (localDir && localWeights.length) {
    const cfg = JSON.parse(await readFile(path.join(localDir, "config.json"), "utf8")) as HfConfig;
    const hasTok = (await readdir(localDir)).includes("tokenizer.model");
    let tokenizerFiles: HfEntry[] = [];
    if (!hasTok && refs.tokenizer) tokenizerFiles = ((await hfTree(refs.tokenizer)).files ?? []).filter((f) => ["tokenizer.model", "tokenizer_config.json"].includes(f.path));
    const problem = !archSupported(cfg) || cfg.attention_bias ? ("arch" as const) : !hasTok && !tokenizerFiles.some((f) => f.path === "tokenizer.model") ? ("tokenizer" as const) : null;
    let size = 0;
    for (const w of localWeights) size += (await stat(path.join(localDir, w))).size;
    plan = { mode: "convert" as const, repo: null, tokenizerRepo: refs.tokenizer, arch: cfg.architectures?.[0] ?? null, sizeBytes: size, problem, alternatives: problem ? await ggufAlternatives(refs.model ?? name) : [], files: [], tokenizerFiles, localDir, tokenizerDir: hasTok ? localDir : null };
  } else if (refs.model && REPO.test(refs.model)) {
    plan = { ...(await planRemote(refs.model, refs.tokenizer, { name, folder, prefill, fromArchive })), localDir: null, tokenizerDir: null };
  } else if (localDir && files.some((f) => /\.bin$/i.test(f.rel))) {
    plan = { mode: "convert" as const, repo: null, tokenizerRepo: null, arch: null, sizeBytes: null, problem: "weights" as const, alternatives: await ggufAlternatives(name), files: [], tokenizerFiles: [], localDir: null, tokenizerDir: null };
  } else return { kind: "unsupported", path: folder, reason: "unknown", name };

  const full = { id, name, folder, prefill, fromArchive, ...plan, prompt: promptFor(refs.template) };
  plans.set(id, full);
  const { files: _f, tokenizerFiles: _t, localDir: _l, tokenizerDir: _d, prompt: _c, ...pub } = full;
  void _f; void _t; void _l; void _d; void _c;
  return { kind: "convert", plan: pub };
}

export async function planForRepo(repo: string): Promise<ConvertPlan | null> {
  if (!REPO.test(repo)) return null;
  const card = await hfText(repo, "README.md");
  const info = readmeInfo(card);
  const name = (info.title ?? repo.split("/")[1]!).slice(0, 80);
  const plan = await planRemote(repo, null, { name, folder: null, prefill: { name, description: info.description, license: licenseFrom(card), generation: {} }, fromArchive: false });
  const id = randomUUID();
  const full = { id, ...plan, localDir: null, tokenizerDir: null, prompt: promptFor(null) };
  plans.set(id, full);
  const { files: _f, tokenizerFiles: _t, localDir: _l, tokenizerDir: _d, prompt: _c, ...pub } = full;
  void _f; void _t; void _l; void _d; void _c;
  return pub;
}

async function download(entry: HfEntry, dir: string, signal: AbortSignal, onBytes: (n: number) => void) {
  const target = path.join(dir, path.basename(entry.path));
  const res = await fetch(resolveUrl(entry.repo, entry.path), { headers: UA, signal, redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`download_failed:${res.status}`);
  if (!res.url.startsWith("https://")) throw new Error("insecure_download");
  const hash = createHash("sha256");
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctrl) {
      hash.update(chunk);
      onBytes(chunk.byteLength);
      ctrl.enqueue(chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body.pipeThrough(counter) as never), createWriteStream(`${target}.part`));
  if (entry.sha256 && hash.digest("hex") !== entry.sha256) {
    await rm(`${target}.part`, { force: true });
    throw new Error("hash_mismatch");
  }
  await rename(`${target}.part`, target);
  return target;
}

async function freeBytes(dir: string) {
  try {
    const s = await statfs(dir);
    return s.bavail * s.bsize;
  } catch {
    return Infinity;
  }
}

async function pickGguf(files: HfEntry[]) {
  const g = await gpuInfo();
  const budget = (g.vramGb && g.backend !== "cpu" ? g.vramGb * 0.85 : ramGb() * 0.5) * 2 ** 30;
  const fit = files.filter((f) => f.size <= budget).sort((a, b) => b.size - a.size);
  return fit[0] ?? [...files].sort((a, b) => a.size - b.size)[0]!;
}

export type PrepareProgress = { id: string; stage: "download" | "convert"; done: number; total: number };

export async function prepare(id: string, onProgress: (p: PrepareProgress) => void): Promise<Source> {
  const plan = plans.get(id);
  if (!plan) throw new Error("plan_unknown");
  if (plan.problem) throw new Error(`plan_${plan.problem}`);
  if (jobs.has(id)) throw new Error("plan_running");
  const controller = new AbortController();
  jobs.set(id, controller);
  const work = path.join(store.modelsDir(), "imports", `prep-${id.slice(0, 8)}`);
  const personal = path.join(store.modelsDir(), "personal");
  await mkdir(work, { recursive: true });
  await mkdir(personal, { recursive: true });
  const slug = plan.name.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 40) || "modele";
  try {
    let outFile: string;
    let origin: FileSource | undefined;
    let sha256: string | undefined;
    if (plan.mode === "gguf") {
      const file = await pickGguf(plan.files);
      if ((await freeBytes(personal)) < file.size * 1.05 + 200 * 2 ** 20) throw new Error("disk_full");
      let done = 0;
      const tmp = await download(file, work, controller.signal, (n) => onProgress({ id, stage: "download", done: (done += n), total: file.size }));
      outFile = path.join(personal, `${slug}-${id.slice(0, 8)}.gguf`);
      await rename(tmp, outFile);
      origin = { type: "url", url: resolveUrl(file.repo, file.path) };
    } else if (!plan.localDir) {
      const recipe: FileSource = {
        type: "hf-convert",
        repo: plan.repo!,
        revision: "main",
        files: plan.files.map((f) => ({ path: f.path, size: f.size, sha256: f.sha256 })),
        tokenizerRepo: plan.tokenizerFiles[0] && plan.tokenizerFiles[0].repo !== plan.repo ? plan.tokenizerFiles[0].repo : null,
        tokenizerFiles: plan.tokenizerFiles.map((f) => ({ path: f.path, size: f.size, sha256: f.sha256 })),
        name: plan.name,
        license: plan.prefill.license,
        prompt: plan.prompt ?? null,
      };
      const total = [...plan.files, ...plan.tokenizerFiles].reduce((n, f) => n + f.size, 0);
      if ((await freeBytes(work)) < total + (plan.sizeBytes ?? total) + 300 * 2 ** 20) throw new Error("disk_full");
      outFile = path.join(personal, `${slug}-${id.slice(0, 8)}.gguf`);
      const r = await materialize(recipe, outFile, { workDir: work, signal: controller.signal, onProgress: (p) => onProgress({ id, ...p }) });
      origin = recipe;
      sha256 = r.sha256;
    } else {
      const downloads = [...plan.files, ...plan.tokenizerFiles];
      const total = downloads.reduce((n, f) => n + f.size, 0);
      const weightBytes = plan.sizeBytes ?? total;
      if ((await freeBytes(work)) < total + weightBytes + 300 * 2 ** 20) throw new Error("disk_full");
      let done = 0;
      for (const f of downloads) await download(f, work, controller.signal, (n) => onProgress({ id, stage: "download", done: (done += n), total }));
      const srcDir = plan.localDir ?? work;
      outFile = path.join(personal, `${slug}-${id.slice(0, 8)}.gguf`);
      await convertToGguf(srcDir, outFile, {
        name: plan.name,
        license: plan.prefill.license,
        tokenizerDir: plan.localDir && !plan.tokenizerDir ? work : undefined,
        prompt: plan.prompt,
        signal: controller.signal,
        onProgress: (p) => onProgress({ id, stage: "convert", ...p }),
      });
    }
    const meta = await readMeta(outFile).catch(() => null);
    const model = await addGeneratedModel(outFile, plan.name, meta ?? undefined, plan.repo ? `https://huggingface.co/${plan.repo}` : undefined, origin, sha256, plan.prefill.generation);
    plans.delete(id);
    const imports = path.join(store.modelsDir(), "imports");
    if (plan.fromArchive && plan.folder && path.resolve(plan.folder).startsWith(imports + path.sep)) {
      const top = path.relative(imports, plan.folder).split(path.sep)[0]!;
      await rm(path.join(imports, top), { recursive: true, force: true });
    }
    return { kind: "gguf", files: [{ path: outFile, size: model.size, meta }], folder: null, fromArchive: false, prefill: plan.prefill };
  } finally {
    jobs.delete(id);
    await rm(work, { recursive: true, force: true });
  }
}

export const cancelPrepare = (id: string) => jobs.get(id)?.abort();
