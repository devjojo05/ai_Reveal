import { app, shell } from "electron";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { verifyDocument } from "../../../src/lib/packages/signing";
import * as store from "./store";

declare const __APP_VERSION__: string;
declare const __SIGNING_PUBLIC_KEYS__: string[];

/**
 * Mises à jour de l'app : le serveur publie une annonce (version, fichier, taille, SHA-256, notes)
 * signée par la clé de la plateforme. L'app ne propose une version que si la signature est valide,
 * télécharge l'installateur en https (ou depuis le serveur local en développement), vérifie la
 * taille et l'empreinte, puis lance l'installateur et se ferme. Rien n'est installé sans un clic.
 */

export interface UpdateInfo {
  version: string;
  current: string;
  notes: string;
  size: number;
  /** Annonce non signée ou signature inconnue : affichée, jamais installée automatiquement. */
  trusted: boolean;
}

interface Announcement { version: string; file: string; size: number; sha256: string; notes?: string; builtAt?: string }

/** 1.10.0 > 1.9.2 ; les suffixes (-beta) sont ignorés. */
export function newer(a: string, b: string): boolean {
  const pa = a.split("-")[0]!.split(".").map(Number);
  const pb = b.split("-")[0]!.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  }
  return false;
}

let latest: (Announcement & { trusted: boolean }) | null = null;
let progress: (p: { done: number; total: number }) => void = () => undefined;
export const onUpdateProgress = (fn: typeof progress) => (progress = fn);

export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const server = store.getServer();
  const res = await fetch(`${server}/download/aimarket-desktop.json`, { cache: "no-store", headers: { "user-agent": `aimarket-desktop/${__APP_VERSION__}` } }).catch(() => null);
  if (!res?.ok) return null;
  const raw = (await res.json().catch(() => null)) as (Announcement & { signed?: { payload: string; signature: string } | null }) | null;
  if (!raw?.version) return null;
  let ann: Announcement = raw;
  let trusted = false;
  if (raw.signed && verifyDocument("update", raw.signed.payload, raw.signed.signature, __SIGNING_PUBLIC_KEYS__)) {
    ann = JSON.parse(raw.signed.payload) as Announcement; // seules les valeurs signées font foi
    trusted = true;
  }
  if (!newer(ann.version, __APP_VERSION__)) return null;
  latest = { ...ann, trusted };
  return { version: ann.version, current: __APP_VERSION__, notes: (ann.notes ?? "").slice(0, 4000), size: ann.size, trusted };
}

export async function installUpdate(): Promise<{ ok: true }> {
  if (!latest) throw new Error("no_update");
  if (!latest.trusted) throw new Error("update_not_signed");
  if (!/^(ai_Reveal|AI-MARKET)-Setup-[\d.]+\.exe$/.test(latest.file)) throw new Error("update_invalid");
  const server = store.getServer();
  if (!/^https:\/\//.test(server) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(server)) throw new Error("insecure_download");
  const dir = path.join(app.getPath("temp"), "aimarket-update");
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, latest.file);
  const part = `${target}.part`;
  const res = await fetch(`${server}/download/${latest.file}`, { headers: { "user-agent": `aimarket-desktop/${__APP_VERSION__}` } });
  if (!res.ok || !res.body) throw new Error(`download_failed:${res.status}`);
  const hash = createHash("sha256");
  let done = 0;
  let last = 0;
  const total = latest.size;
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctrl) {
      done += chunk.byteLength;
      if (done > total) throw new Error("update_invalid");
      hash.update(chunk);
      if (Date.now() - last > 250) {
        last = Date.now();
        progress({ done, total });
      }
      ctrl.enqueue(chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(res.body.pipeThrough(counter) as never), createWriteStream(part));
    if ((await stat(part)).size !== total || hash.digest("hex") !== latest.sha256) throw new Error("update_hash_mismatch");
    await rename(part, target);
  } catch (e) {
    await rm(part, { force: true });
    throw e;
  }
  progress({ done: total, total });
  // Tests automatisés : téléchargement et vérification complets, sans lancer l'installateur.
  if (process.env.AIMARKET_NO_EXTERNAL === "1") return { ok: true };
  // L'installateur (NSIS) remplace l'app : on le lance, puis on ferme l'app pour libérer les fichiers.
  const err = await shell.openPath(target);
  if (err) throw new Error(err);
  setTimeout(() => app.quit(), 800);
  return { ok: true };
}
