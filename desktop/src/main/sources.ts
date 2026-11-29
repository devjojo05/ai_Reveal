import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, open, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { readMeta } from "./personal";
import { analyzeProject, looksLikeProject } from "./projects";
import type { HfFile, Source, Unsupported } from "../shared/ipc";
import * as store from "./store";

const SKIP_DIRS = new Set(["node_modules", ".git", "__pycache__", ".venv", "venv"]);
const ENTRY_CANDIDATES = ["index.js", "index.mjs", "main.js", "main.mjs", "model.js", "app.js"];
const SHARD = /-(\d{5})-of-(\d{5})\.gguf$/i;
const isMmproj = (p: string) => /mmproj/i.test(path.basename(p));
const MAX_ARCHIVE = 64 * 2 ** 30;

async function hasGgufMagic(file: string) {
  const fh = await open(file, "r");
  try {
    const b = Buffer.alloc(4);
    await fh.read(b, 0, 4, 0);
    return b.toString("ascii") === "GGUF";
  } finally {
    await fh.close();
  }
}

async function walk(root: string, depth = 3, limit = 3000) {
  const out: { rel: string; abs: string; size: number }[] = [];
  async function go(dir: string, rel: string, d: number) {
    if (out.length >= limit) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (out.length >= limit) return;
      if (e.name.startsWith(".")) continue;
      const abs = path.join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (d > 0 && !SKIP_DIRS.has(e.name)) await go(abs, r, d - 1);
      } else if (e.isFile()) {
        const s = await stat(abs).catch(() => null);
        if (s) out.push({ rel: r, abs, size: s.size });
      }
    }
  }
  await go(root, "", depth);
  return out;
}

async function ggufFiles(list: { abs: string; size: number }[]) {
  const files = [];
  for (const f of list.slice(0, 8)) {
    if (!(await hasGgufMagic(f.abs).catch(() => false))) continue;
    files.push({ path: f.abs, size: f.size, meta: await readMeta(f.abs).catch(() => null) });
  }
  return files.sort((a, b) => a.size - b.size);
}

async function hfName(folder: string) {
  try {
    const cfg = JSON.parse(await readFile(path.join(folder, "config.json"), "utf8")) as { _name_or_path?: string };
    if (cfg._name_or_path) return cfg._name_or_path;
  } catch {
  }
  return path.basename(folder);
}

export async function detectFolder(folder: string, fromArchive = false): Promise<Source> {
  const top = await readdir(folder).catch(() => [] as string[]);
  if (top.includes("aimarket.json")) return { kind: "project", folder, fromArchive };
  const all = await walk(folder);
  if (!all.length) return { kind: "unsupported", path: folder, reason: "empty", name: path.basename(folder) };
  const ggufs = all.filter((f) => /\.gguf$/i.test(f.rel) && !isMmproj(f.rel));
  const whole = ggufs.filter((f) => !SHARD.test(f.rel));
  if (whole.length) {
    const files = await ggufFiles(whole);
    if (files.length) return { kind: "gguf", files, folder, fromArchive };
  }
  if (ggufs.length) return { kind: "unsupported", path: folder, reason: "split", name: path.basename(folder) };
  let entry = ENTRY_CANDIDATES.find((c) => top.includes(c)) ?? null;
  if (!entry && top.includes("package.json")) {
    try {
      const pkg = JSON.parse(await readFile(path.join(folder, "package.json"), "utf8")) as { main?: string; module?: string };
      const main = (pkg.module ?? pkg.main ?? "").replace(/^\.\//, "");
      if (main && /\.m?js$/.test(main) && all.some((f) => f.rel === main)) entry = main;
    } catch {
    }
  }
  if (entry) {
    const assets = [...new Set(all.map((f) => path.extname(f.rel).toLowerCase()).filter((x) => [".onnx", ".wasm", ".bin", ".json", ".tflite", ".safetensors"].includes(x)))];
    return { kind: "web", folder, entry, files: all.length, size: all.reduce((n, f) => n + f.size, 0), assets, fromArchive };
  }
  if (looksLikeProject(all)) {
    try {
      return await analyzeProject(folder, fromArchive);
    } catch {
      return { kind: "unsupported", path: folder, reason: "unknown", name: path.basename(folder) };
    }
  }
  const name = await hfName(folder);
  if (all.some((f) => /\.safetensors$/i.test(f.rel))) return { kind: "unsupported", path: folder, reason: "safetensors", name };
  if (all.some((f) => /(pytorch_model.*\.bin|\.pt|\.pth|\.ckpt)$/i.test(f.rel))) return { kind: "unsupported", path: folder, reason: "pytorch", name };
  if (all.some((f) => /\.onnx$/i.test(f.rel))) return { kind: "unsupported", path: folder, reason: "onnx", name };
  if (all.some((f) => isMmproj(f.rel))) return { kind: "unsupported", path: folder, reason: "mmproj", name };
  return { kind: "unsupported", path: folder, reason: "unknown", name };
}

export async function detectFile(file: string): Promise<Source> {
  const name = path.basename(file).replace(/\.[^.]+$/, "");
  const ext = path.extname(file).toLowerCase();
  const size = (await stat(file)).size;
  if (ext === ".gguf") {
    if (isMmproj(file)) return { kind: "unsupported", path: file, reason: "mmproj", name };
    if (SHARD.test(file)) return { kind: "unsupported", path: file, reason: "split", name };
    if (!(await hasGgufMagic(file))) return { kind: "unsupported", path: file, reason: "not_gguf", name };
    return { kind: "gguf", files: [{ path: file, size, meta: await readMeta(file).catch(() => null) }], folder: null, fromArchive: false };
  }
  if (ext === ".zip") return extractArchive(file);
  if (path.basename(file).toLowerCase() === "aimarket.json") return { kind: "project", folder: path.dirname(file), fromArchive: false };
  if ([".js", ".mjs"].includes(ext)) {
    const d = await detectFolder(path.dirname(file));
    if (d.kind === "web") return { ...d, entry: path.basename(file) };
    return { kind: "web", folder: path.dirname(file), entry: path.basename(file), files: 1, size, assets: [], fromArchive: false };
  }
  if (ext === ".safetensors") return { kind: "unsupported", path: file, reason: "safetensors", name };
  if ([".bin", ".pt", ".pth", ".ckpt"].includes(ext)) return { kind: "unsupported", path: file, reason: "pytorch", name };
  if (ext === ".onnx") return { kind: "unsupported", path: file, reason: "onnx", name };
  return { kind: "unsupported", path: file, reason: "unknown", name };
}

export async function detectPaths(paths: string[]): Promise<Source> {
  if (paths.length > 1 && paths.every((p) => /\.gguf$/i.test(p))) {
    const results = await Promise.all(paths.slice(0, 8).map((p) => detectFile(p)));
    const files = results.flatMap((r) => (r.kind === "gguf" ? r.files : []));
    if (files.length) return { kind: "gguf", files: files.sort((a, b) => a.size - b.size), folder: null, fromArchive: false };
    return results[0]!;
  }
  const first = paths[0]!;
  const s = await stat(first);
  return s.isDirectory() ? detectFolder(first) : detectFile(first);
}

function zipEntries(buf: Buffer, fileSize: number, readAt: (pos: number, len: number) => Promise<Buffer>) {
  return (async () => {
    const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0) throw new Error("archive_invalid");
    let count = buf.readUInt16LE(eocd + 10);
    let cdSize = buf.readUInt32LE(eocd + 12);
    let cdOffset = buf.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      const loc = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x06, 0x07]), eocd);
      if (loc < 0) throw new Error("archive_invalid");
      const recPos = Number(buf.readBigUInt64LE(loc + 8));
      const rec = await readAt(recPos, 56);
      if (rec.readUInt32LE(0) !== 0x06064b50) throw new Error("archive_invalid");
      count = Number(rec.readBigUInt64LE(32));
      cdSize = Number(rec.readBigUInt64LE(40));
      cdOffset = Number(rec.readBigUInt64LE(48));
    }
    if (count > 20_000 || cdSize > 64 * 2 ** 20 || cdOffset + cdSize > fileSize) throw new Error("archive_invalid");
    const cd = await readAt(cdOffset, cdSize);
    const entries: { name: string; size: number }[] = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error("archive_invalid");
      let usize = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const name = cd.subarray(p + 46, p + 46 + nameLen).toString("utf8");
      if (usize === 0xffffffff) {
        const extra = cd.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen);
        let q = 0;
        while (q + 4 <= extra.length) {
          const id = extra.readUInt16LE(q);
          const len = extra.readUInt16LE(q + 2);
          if (id === 0x0001 && len >= 8) usize = Number(extra.readBigUInt64LE(q + 4));
          q += 4 + len;
        }
      }
      entries.push({ name, size: usize });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  })();
}

export async function inspectArchive(file: string) {
  const fh = await open(file, "r");
  try {
    const size = (await fh.stat()).size;
    const tail = Math.min(size, 66_000 + 22);
    const buf = Buffer.alloc(tail);
    await fh.read(buf, 0, tail, size - tail);
    const readAt = async (pos: number, len: number) => {
      const b = Buffer.alloc(len);
      await fh.read(b, 0, len, pos);
      return b;
    };
    const entries = await zipEntries(buf, size, readAt);
    for (const e of entries) {
      const n = e.name.replace(/\\/g, "/");
      if (n.startsWith("/") || /^[a-z]:/i.test(n) || n.split("/").includes("..")) throw new Error("archive_invalid");
    }
    const total = entries.reduce((n, e) => n + e.size, 0);
    return { entries: entries.length, total };
  } finally {
    await fh.close();
  }
}

const importsDir = () => path.join(store.modelsDir(), "imports");
export const isImported = (p: string) => path.resolve(p).startsWith(importsDir() + path.sep);

async function extractArchive(file: string): Promise<Source> {
  const name = path.basename(file).replace(/\.zip$/i, "");
  let info;
  try {
    info = await inspectArchive(file);
  } catch {
    return { kind: "unsupported", path: file, reason: "archive_invalid", name };
  }
  if (info.total > MAX_ARCHIVE) return { kind: "unsupported", path: file, reason: "archive_too_large", name };
  const dest = path.join(importsDir(), `${name.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 40)}-${randomUUID().slice(0, 8)}`);
  await mkdir(dest, { recursive: true });
  const tar = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  try {
    await promisify(execFile)(tar, ["-xf", file, "-C", dest], { windowsHide: true, timeout: 30 * 60_000 });
  } catch {
    await rm(dest, { recursive: true, force: true });
    return { kind: "unsupported", path: file, reason: "archive_invalid", name };
  }
  let root = dest;
  const top = (await readdir(dest)).filter((n) => !n.startsWith(".") && n !== "__MACOSX");
  if (top.length === 1 && (await stat(path.join(dest, top[0]!))).isDirectory()) root = path.join(dest, top[0]!);
  const d = await detectFolder(root, true);
  if (d.kind === "unsupported" || (d.kind === "convert" && (d.plan.problem || d.plan.repo))) await rm(dest, { recursive: true, force: true });
  return d.kind === "unsupported" ? { ...d, path: file } : d;
}

export async function wipeImports() {
  await rm(importsDir(), { recursive: true, force: true });
}

export function parseHfUrl(raw: string): { repo: string; revision: string; file: string | null } | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || (u.hostname !== "huggingface.co" && u.hostname !== "www.huggingface.co")) return null;
  const parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] === "models") parts.shift();
  if (parts.length < 2) return null;
  const [org, name, mode, rev, ...rest] = parts;
  if (!/^[\w.-]{1,96}$/.test(org!) || !/^[\w.-]{1,96}$/.test(name!)) return null;
  const revision = mode && ["tree", "blob", "resolve"].includes(mode) && rev ? rev : "main";
  if (!/^[\w.-]{1,96}$/.test(revision)) return null;
  const file = (mode === "blob" || mode === "resolve") && rest.length ? rest.join("/") : null;
  return { repo: `${org}/${name}`, revision, file };
}

export async function hfFiles(raw: string): Promise<{ repo: string; revision: string; file: string | null; files: HfFile[] }> {
  const ref = parseHfUrl(raw);
  if (!ref) throw new Error("hf_url_invalid");
  const res = await fetch(`https://huggingface.co/api/models/${ref.repo}/tree/${encodeURIComponent(ref.revision)}?recursive=1`, { headers: { "user-agent": "aimarket-desktop", accept: "application/json" } }).catch(() => null);
  if (!res) throw new Error("network");
  if (res.status === 401 || res.status === 403) throw new Error("hf_gated");
  if (res.status === 404) throw new Error("hf_not_found");
  if (!res.ok) throw new Error(`hf_error:${res.status}`);
  const tree = (await res.json()) as { type: string; path: string; size: number; lfs?: { oid: string; size: number } }[];
  const files: HfFile[] = tree
    .filter((e) => e.type === "file" && /\.gguf$/i.test(e.path))
    .slice(0, 200)
    .map((e) => ({ path: e.path, size: e.lfs?.size ?? e.size, sha256: e.lfs?.oid && /^[0-9a-f]{64}$/.test(e.lfs.oid) ? e.lfs.oid : null, kind: isMmproj(e.path) ? "mmproj" : SHARD.test(e.path) ? "split" : "model" }));
  return { ...ref, files: files.sort((a, b) => a.size - b.size) };
}

export const hfResolveUrl = (repo: string, revision: string, file: string) => `https://huggingface.co/${repo}/resolve/${encodeURIComponent(revision)}/${file.split("/").map(encodeURIComponent).join("/")}`;
