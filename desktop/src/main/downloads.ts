import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { PackageManifest } from "../../../src/lib/packages/signing";
import * as store from "./store";
import { fileSourceSchema, materialize } from "../../../src/lib/packages/source";
import type { InstallState } from "../shared/ipc";

type Progress = { state: InstallState; done: number; total: number; error?: string };
const states = new Map<string, Progress>();
const controllers = new Map<string, AbortController>();
let emit: (packageId: string, p: Progress) => void = () => undefined;

export function onProgress(fn: typeof emit) {
  emit = fn;
}

export function downloadState(packageId: string): Progress {
  const live = states.get(packageId);
  if (live) return live;
  const p = store.packages()[packageId];
  return p?.installed ? { state: "installed", done: 1, total: 1 } : { state: "none", done: 0, total: 0 };
}

function set(packageId: string, p: Progress) {
  states.set(packageId, p);
  emit(packageId, p);
}

async function sha256File(file: string): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) h.update(chunk as Buffer);
  return h.digest("hex");
}

export const encryptedPath = (packageId: string, fileId: string) => path.join(store.modelsDir(), packageId, `${fileId}.aimenc`);

export async function install(packageId: string, manifest: PackageManifest, auth: { server: string; apiKey: string }, wanted: Set<string>) {
  if (controllers.has(packageId)) return;
  const controller = new AbortController();
  controllers.set(packageId, controller);
  const files = manifest.files.filter((f) => wanted.has(f.id));
  const total = files.reduce((n, f) => n + Number(f.encryptedSize), 0);
  let doneBefore = 0;
  try {
    await mkdir(path.join(store.modelsDir(), packageId), { recursive: true });
    for (const f of files) {
      const target = encryptedPath(packageId, f.id);
      const size = Number(f.encryptedSize);
      const existing = await stat(target).catch(() => null);
      if (existing?.size === size && store.packages()[packageId]?.files[f.id]?.done) {
        doneBefore += size;
        continue;
      }
      if (f.hosting === "SOURCE") {
        const src = fileSourceSchema.safeParse(f.source);
        if (!src.success) throw new Error("manifest_invalid");
        const tmp = `${target}.src`;
        const r = await materialize(src.data, tmp, {
          workDir: path.join(store.modelsDir(), packageId, "work"),
          signal: controller.signal,
          onProgress: (p) => set(packageId, { state: "downloading", done: doneBefore + (p.total ? Math.round((p.done / p.total) * size * (p.stage === "convert" ? 1 : 0.9)) : 0), total }),
        });
        await rm(path.join(store.modelsDir(), packageId, "work"), { recursive: true, force: true });
        set(packageId, { state: "verifying", done: doneBefore + size, total });
        if (r.sha256 !== f.sha256Plain || r.size !== size) {
          await rm(tmp, { force: true });
          throw new Error("file_hash_mismatch");
        }
        await rename(tmp, target);
        const ps = store.packages()[packageId]!;
        store.putPackage(packageId, { ...ps, files: { ...ps.files, [f.id]: { done: true } } });
        doneBefore += size;
        continue;
      }
      const part = `${target}.part`;
      let offset = (await stat(part).catch(() => null))?.size ?? 0;
      if (offset > size) {
        await rm(part, { force: true });
        offset = 0;
      }
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(f.id)) throw new Error("manifest_invalid");
      const url = f.hosting === "PLATFORM" ? `${auth.server}/api/v1/library/files/${f.id}` : f.url!;
      if (f.hosting === "EXTERNAL" && !/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)) throw new Error("insecure_download");
      while (offset < size) {
        const res = await fetch(url, {
          headers: { ...(f.hosting === "PLATFORM" ? { authorization: `Bearer ${auth.apiKey}` } : {}), ...(offset ? { range: `bytes=${offset}-` } : {}), "user-agent": "aimarket-desktop" },
          signal: controller.signal,
          redirect: "follow",
        });
        if (offset && res.status === 200) offset = 0;
        if (!res.ok || !res.body) throw new Error(`download_failed:${res.status}`);
        const fh = await open(part, offset ? "r+" : "w");
        try {
          const reader = res.body.getReader();
          let last = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (offset + value.byteLength > size) throw new Error("download_too_large");
            await fh.write(value, 0, value.byteLength, offset);
            offset += value.byteLength;
            if (Date.now() - last > 200) {
              set(packageId, { state: "downloading", done: doneBefore + offset, total });
              last = Date.now();
            }
          }
        } finally {
          await fh.close();
        }
      }
      set(packageId, { state: "verifying", done: doneBefore + size, total });
      if ((await sha256File(part)) !== f.sha256Encrypted) {
        await rm(part, { force: true });
        throw new Error("file_hash_mismatch");
      }
      await rename(part, target);
      const p = store.packages()[packageId]!;
      store.putPackage(packageId, { ...p, files: { ...p.files, [f.id]: { done: true } } });
      doneBefore += size;
    }
    const p = store.packages()[packageId]!;
    const kept: Record<string, { done: boolean }> = {};
    for (const f of manifest.files) {
      if (wanted.has(f.id)) kept[f.id] = p.files[f.id] ?? { done: true };
      else await rm(encryptedPath(packageId, f.id), { force: true });
    }
    store.putPackage(packageId, { ...p, files: kept, installed: true });
    set(packageId, { state: "installed", done: total, total });
  } catch (e) {
    const aborted = controller.signal.aborted;
    set(packageId, aborted ? { state: "none", done: 0, total } : { state: "error", done: doneBefore, total, error: e instanceof Error ? e.message : String(e) });
  } finally {
    controllers.delete(packageId);
    if (states.get(packageId)?.state === "installed" || states.get(packageId)?.state === "none") states.delete(packageId);
  }
}

export function cancel(packageId: string) {
  controllers.get(packageId)?.abort();
}
