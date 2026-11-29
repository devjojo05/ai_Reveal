import { app, safeStorage } from "electron";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * État persistant de l'app (dossier utilisateur). Les secrets (clé API, clé privée de l'appareil)
 * sont chiffrés par le système (DPAPI sous Windows) : illisibles sur un autre compte ou une autre machine.
 */

export interface InstalledPackage {
  productId: string;
  productName: string;
  version: string;
  runtime: "LLAMA_CPP" | "WEB";
  manifest: string;
  signature: string;
  /** Clé de contenu chiffrée pour cet appareil (seule sa clé privée l'ouvre). */
  sealedKey?: string;
  licence?: { payload: string; signature: string };
  files: Record<string, { done: boolean }>;
  installed: boolean;
  /** Variante choisie (fichier GGUF) quand le modèle en propose plusieurs. */
  variant?: string;
}

interface Persisted {
  serverUrl: string;
  modelsDir?: string;
  apiKey?: string;
  user?: { id: string; displayName: string; wallet: string | null; roles: string[] };
  device?: { id?: string; publicKey: string; privateKey: string };
  packages: Record<string, InstalledPackage>;
  /** Heure la plus récente observée (licences, démarrages) : une horloge reculée est détectée. */
  clockHighWater?: number;
  /** Modèles ajoutés par l'utilisateur pour son usage privé (non publiés, non vérifiés). */
  personalModels?: import("./personal").PersonalModel[];
  /** Langue de l'interface (boîtes de dialogue du système comprises). */
  lang?: "fr" | "en";
  /** IA lancées récemment (raccourcis de la bibliothèque). */
  recent?: { key: string; title: string; at: string }[];
}

declare const __DEFAULT_SERVER__: string;

const file = () => path.join(app.getPath("userData"), "aimarket.json");
let state: Persisted | null = null;

function protect(value: string): string {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Chiffrement du système indisponible : impossible de protéger les secrets.");
  return safeStorage.encryptString(value).toString("base64");
}
function unprotect(value: string): string {
  return safeStorage.decryptString(Buffer.from(value, "base64"));
}

export const tr = (fr: string, en: string) => (load().lang === "en" ? en : fr);

export function touchRecent(key: string, title: string) {
  const s = load();
  s.recent = [{ key, title, at: new Date().toISOString() }, ...(s.recent ?? []).filter((r) => r.key !== key)].slice(0, 6);
  save();
}

export function load(): Persisted {
  if (state) return state;
  try {
    state = JSON.parse(readFileSync(file(), "utf8")) as Persisted;
    state.packages ??= {};
  } catch {
    state = { serverUrl: __DEFAULT_SERVER__, packages: {} };
  }
  return state;
}

export function save() {
  if (!state) return;
  mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = `${file()}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
  renameSync(tmp, file());
}

export const getServer = () => load().serverUrl.replace(/\/+$/, "");
export function setServer(url: string) {
  const s = load();
  s.serverUrl = url.replace(/\/+$/, "");
  save();
}

export function modelsDir(): string {
  return load().modelsDir || path.join(app.getPath("userData"), "models");
}
export function setModelsDir(dir: string) {
  load().modelsDir = dir;
  save();
}

export function getApiKey(): string | null {
  const s = load();
  return s.apiKey ? unprotect(s.apiKey) : null;
}
export function setSession(apiKey: string | null, user: Persisted["user"] | null) {
  const s = load();
  if (apiKey) s.apiKey = protect(apiKey);
  else delete s.apiKey;
  if (user) s.user = user;
  else delete s.user;
  save();
}
export const getUser = () => load().user ?? null;

export function getDevice(): { id?: string; publicKey: string; privateKey: string } | null {
  const d = load().device;
  return d ? { id: d.id, publicKey: d.publicKey, privateKey: unprotect(d.privateKey) } : null;
}
export function setDevice(d: { id?: string; publicKey: string; privateKey: string }) {
  load().device = { id: d.id, publicKey: d.publicKey, privateKey: protect(d.privateKey) };
  save();
}
export function setDeviceId(id: string) {
  const s = load();
  if (s.device) s.device.id = id;
  save();
}

export const packages = () => load().packages;

/**
 * Horloge de confiance : retient l'heure la plus récente jamais vue. Si l'heure du PC est
 * nettement antérieure (horloge reculée pour prolonger une licence hors ligne), on le signale.
 */
export function observeTime(ms: number) {
  const s = load();
  if (!s.clockHighWater || ms > s.clockHighWater) {
    s.clockHighWater = ms;
    save();
  }
}
export function clockRolledBack(toleranceMs = 15 * 60_000): boolean {
  const hw = load().clockHighWater;
  return Boolean(hw && Date.now() < hw - toleranceMs);
}
export function putPackage(id: string, p: InstalledPackage) {
  load().packages[id] = p;
  save();
}
export function removePackage(id: string) {
  delete load().packages[id];
  save();
}
