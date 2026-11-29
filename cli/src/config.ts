import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Configuration locale : ~/.aimarket/config.json (une clé API par serveur).
 * Variables prioritaires : AIMARKET_URL, AIMARKET_API_KEY (utile en CI).
 */
export interface Profile {
  apiKey: string;
  wallet?: string | null;
  displayName?: string;
}

export interface Config {
  current?: string;
  profiles: Record<string, Profile>;
}

export const DEFAULT_URL = "http://localhost:3000";

export function configDir(): string {
  return path.join(process.env.AIMARKET_HOME || os.homedir(), ".aimarket");
}

const configFile = () => path.join(configDir(), "config.json");

export async function loadConfig(): Promise<Config> {
  try {
    const raw = JSON.parse(await readFile(configFile(), "utf8")) as Config;
    return { current: raw.current, profiles: raw.profiles ?? {} };
  } catch {
    return { profiles: {} };
  }
}

export async function saveConfig(cfg: Config) {
  await mkdir(configDir(), { recursive: true });
  await writeFile(configFile(), `${JSON.stringify(cfg, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  // Clé API : lisible par le seul utilisateur (sans effet sous Windows, protégé par le profil).
  await chmod(configFile(), 0o600).catch(() => undefined);
}

export const normalizeUrl = (u: string) => u.trim().replace(/\/+$/, "");

/** https obligatoire (sauf adresse locale) : la clé API ne doit jamais circuler en clair. */
export function assertSecureServer(url: string) {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`Adresse de serveur invalide : ${url}`);
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new Error(`Adresse refusée : ${url}. Le serveur doit être en https (http accepté seulement pour localhost).`);
}

export async function resolveTarget(flagUrl?: string) {
  const cfg = await loadConfig();
  const url = normalizeUrl(flagUrl || process.env.AIMARKET_URL || cfg.current || DEFAULT_URL);
  assertSecureServer(url);
  const apiKey = process.env.AIMARKET_API_KEY || cfg.profiles[url]?.apiKey || null;
  return { url, apiKey, cfg };
}
