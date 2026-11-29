import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as store from "./store";
import { inspectGguf } from "../../../cli/src/inspect";

/**
 * Modèles personnels : des fichiers GGUF que l'utilisateur ajoute lui-même (fichier du PC,
 * glisser-déposer, lien Hugging Face) pour s'en servir en privé, sans les publier. Ils ne passent
 * pas par la vérification de la plateforme : l'app l'indique (« non vérifié »).
 */

export interface PersonalModel {
  id: string;
  name: string;
  path: string;
  size: number;
  addedAt: string;
  /** Téléchargé par l'app (supprimé avec l'entrée) ou fichier de l'utilisateur (laissé en place). */
  source: "file" | "url";
  url?: string;
  /** Empreinte du fichier téléchargé, à comparer avec celle affichée par Hugging Face. */
  sha256?: string;
  /** Lu dans l'en-tête du fichier. */
  meta?: ModelMeta;
}

export interface ModelMeta {
  name: string | null;
  architecture: string | null;
  quantization: string | null;
  contextLength: number | null;
  license: string | null;
  hasChatTemplate: boolean;
}

export async function readMeta(file: string): Promise<ModelMeta> {
  const s = await inspectGguf(file);
  return { name: s.name, architecture: s.architecture, quantization: s.quantization, contextLength: s.contextLength, license: s.license ?? null, hasChatTemplate: s.hasChatTemplate };
}

const MAX_SIZE = 200 * 2 ** 30;
const personalDir = () => path.join(store.modelsDir(), "personal");

/** Un vrai GGUF commence par « GGUF ». */
async function isGguf(file: string) {
  const fh = await open(file, "r");
  try {
    const b = Buffer.alloc(4);
    await fh.read(b, 0, 4, 0);
    return b.toString("ascii") === "GGUF";
  } finally {
    await fh.close();
  }
}

export const listPersonal = (): PersonalModel[] => store.load().personalModels ?? [];

function save(list: PersonalModel[]) {
  store.load().personalModels = list;
  store.save();
}

export async function addPersonalFile(file: string, name?: string): Promise<PersonalModel> {
  const abs = path.resolve(file);
  if (!/\.gguf$/i.test(abs)) throw new Error("not_gguf");
  const info = await stat(abs).catch(() => null);
  if (!info?.isFile()) throw new Error("model_missing");
  if (!(await isGguf(abs))) throw new Error("not_gguf");
  const existing = listPersonal().find((m) => m.path === abs);
  if (existing) return existing;
  const meta = await readMeta(abs).catch(() => undefined);
  const m: PersonalModel = { id: randomUUID(), name: (name || path.basename(abs, path.extname(abs))).slice(0, 80), path: abs, size: info.size, addedAt: new Date().toISOString(), source: "file", meta };
  save([...listPersonal(), m]);
  return m;
}

/** Lien de page Hugging Face (…/blob/…) → lien du fichier (…/resolve/…). */
export function normalizeModelUrl(raw: string): URL {
  const url = new URL(raw.trim());
  if (url.protocol !== "https:") throw new Error("insecure_download");
  if (url.hostname === "huggingface.co" || url.hostname.endsWith(".huggingface.co")) url.pathname = url.pathname.replace("/blob/", "/resolve/");
  if (!/\.gguf$/i.test(url.pathname)) throw new Error("not_gguf");
  return url;
}

const downloads = new Map<string, AbortController>();

export async function downloadPersonal(raw: string, expectedSha256: string | undefined, onProgress: (p: { id: string; done: number; total: number; state: "downloading" | "done" | "error"; error?: string; name: string }) => void): Promise<{ id: string }> {
  const url = normalizeModelUrl(raw);
  const id = randomUUID();
  const name = decodeURIComponent(url.pathname.split("/").pop()!).replace(/\.gguf$/i, "").slice(0, 80);
  const controller = new AbortController();
  downloads.set(id, controller);
  void (async () => {
    await mkdir(personalDir(), { recursive: true });
    const target = path.join(personalDir(), `${name.replace(/[^A-Za-z0-9._-]+/g, "-")}-${id.slice(0, 8)}.gguf`);
    const part = `${target}.part`;
    try {
      const res = await fetch(url, { signal: controller.signal, redirect: "follow", headers: { "user-agent": "aimarket-desktop" } });
      if (!res.ok || !res.body) throw new Error(`download_failed:${res.status}`);
      if (!res.url.startsWith("https://")) throw new Error("insecure_download");
      const total = Number(res.headers.get("content-length") ?? 0);
      if (total > MAX_SIZE) throw new Error("file_too_large");
      let done = 0;
      let last = 0;
      const hash = createHash("sha256");
      const counter = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, ctrl) {
          done += chunk.byteLength;
          hash.update(chunk);
          if (done > MAX_SIZE) throw new Error("file_too_large");
          if (Date.now() - last > 250) {
            last = Date.now();
            onProgress({ id, done, total, state: "downloading", name });
          }
          ctrl.enqueue(chunk);
        },
      });
      await pipeline(Readable.fromWeb(res.body.pipeThrough(counter) as never), createWriteStream(part));
      if (!(await isGguf(part))) throw new Error("not_gguf");
      const sha256 = hash.digest("hex");
      if (expectedSha256 && expectedSha256.toLowerCase() !== sha256) throw new Error("hash_mismatch");
      await rename(part, target);
      const size = (await stat(target)).size;
      const meta = await readMeta(target).catch(() => undefined);
      save([...listPersonal(), { id, name, path: target, size, addedAt: new Date().toISOString(), source: "url", url: url.toString(), sha256, meta }]);
      onProgress({ id, done: size, total: size, state: "done", name });
    } catch (e) {
      await rm(part, { force: true });
      onProgress({ id, done: 0, total: 0, state: "error", error: controller.signal.aborted ? "canceled" : e instanceof Error ? e.message : String(e), name });
    } finally {
      downloads.delete(id);
    }
  })();
  return { id };
}

export const cancelPersonal = (id: string) => downloads.get(id)?.abort();

export async function removePersonal(id: string) {
  const m = listPersonal().find((x) => x.id === id);
  if (!m) return;
  // Seul un fichier téléchargé par l'app est supprimé ; un fichier de l'utilisateur reste à sa place.
  if (m.source === "url" && path.resolve(m.path).startsWith(personalDir() + path.sep)) await rm(m.path, { force: true });
  save(listPersonal().filter((x) => x.id !== id));
}

/** Efface tous les modèles personnels téléchargés par l'app (les fichiers de l'utilisateur restent en place). */
export async function wipePersonal() {
  for (const d of downloads.values()) d.abort();
  await rm(personalDir(), { recursive: true, force: true });
  save([]);
}

export function renamePersonal(id: string, name: string) {
  save(listPersonal().map((m) => (m.id === id ? { ...m, name: name.trim().slice(0, 80) || m.name } : m)));
}
