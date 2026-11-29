import { app } from "electron";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { decryptFile } from "../../../src/lib/packages/format";
import type { PackageManifest } from "../../../src/lib/packages/signing";
import { encryptedPath } from "./downloads";

/**
 * Fichiers déchiffrés le temps de l'exécution, dans le dossier privé de l'app ; supprimés à la
 * fermeture de la session d'IA, à la fermeture de l'app, et au démarrage suivant (si l'app a été
 * interrompue). Sur le disque, en dehors de l'exécution, les modèles restent chiffrés.
 * Protection dissuasive : un utilisateur déterminé peut copier le fichier pendant l'exécution.
 */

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
