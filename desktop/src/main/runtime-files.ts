import { app } from "electron";
import { copyFile, link, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { decryptFile } from "../../../src/lib/packages/format";
import type { PackageManifest } from "../../../src/lib/packages/signing";
import { encryptedPath } from "./downloads";

const root = () => path.join(app.getPath("userData"), "runtime");
export const runtimeDir = (packageId: string) => path.join(root(), packageId);

export async function purgeAllRuntime() {
  await rm(root(), { recursive: true, force: true });
}

export async function decryptPackage(packageId: string, manifest: PackageManifest, key: Buffer, onProgress: (done: number, total: number) => void, wanted?: Set<string>): Promise<string> {
  const dir = runtimeDir(packageId);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const files = manifest.files.filter((f) => !wanted || wanted.has(f.id));
  const total = files.reduce((n, f) => n + Number(f.size), 0);
  let before = 0;
  for (const f of files) {
    const out = path.join(dir, ...f.path.split("/"));
    if (!out.startsWith(dir + path.sep)) throw new Error("path_invalid");
    await mkdir(path.dirname(out), { recursive: true });
    if (f.hosting === "SOURCE") {
      await link(encryptedPath(packageId, f.id), out).catch(() => copyFile(encryptedPath(packageId, f.id), out));
      before += Number(f.size);
      onProgress(before, total);
      continue;
    }
    await decryptFile(encryptedPath(packageId, f.id), out, key, {
      expectedSha256Plain: f.sha256Plain,
      onProgress: (d) => onProgress(before + Number(d), total),
    });
    before += Number(f.size);
  }
  return dir;
}

export async function cleanRuntime(packageId: string) {
  await rm(runtimeDir(packageId), { recursive: true, force: true });
}
