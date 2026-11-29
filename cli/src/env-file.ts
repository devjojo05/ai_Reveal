import { readFile } from "node:fs/promises";
import path from "node:path";

/** Lecteur minimal de fichier .env (KEY=valeur, guillemets, commentaires). Sans dépendance. */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2]!;
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
      if (m[2]!.startsWith('"')) value = value.replace(/\\n/g, "\n");
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }
    out[m[1]!] = value;
  }
  return out;
}

/** Variable d'environnement, ou à défaut celle du fichier .env du projet. */
export async function readSecret(dir: string, name: string): Promise<string | undefined> {
  if (process.env[name]) return process.env[name];
  try {
    return parseEnv(await readFile(path.join(dir, ".env"), "utf8"))[name] || undefined;
  } catch {
    return undefined;
  }
}
