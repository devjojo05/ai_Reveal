import { createHash, hkdfSync } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import { Readable } from "node:stream";
import { db } from "./db";
import { decryptFile, encryptFile } from "@/lib/packages/format";

/**
 * Sauvegardes logiques de la base, sans outil externe (fonctionne avec le PostgreSQL embarqué
 * comme avec un PostgreSQL de production) : chaque ligne de chaque table est exportée en JSON
 * (to_jsonb), compressée, puis CHIFFRÉE (AES-256-GCM, clé dérivée d'ENCRYPTION_KEY) — une sauvegarde
 * contient des données personnelles et ne doit pas être lisible si elle est copiée ailleurs.
 * La restauration recharge toutes les tables dans une seule transaction, après avoir vérifié que
 * le schéma (liste des migrations) est identique.
 */

export const BACKUP_EXT = ".aimbak";
const KEEP = 14;

export function backupDir(): string {
  const custom = process.env.BACKUP_DIR;
  return custom ? path.resolve(/*turbopackIgnore: true*/ custom) : path.join(/*turbopackIgnore: true*/ process.cwd(), ".data", "backups");
}

function backupKey(): Buffer {
  const raw = Buffer.from(process.env.ENCRYPTION_KEY ?? "", "base64");
  if (raw.length !== 32) throw new Error("ENCRYPTION_KEY manquante : impossible de chiffrer la sauvegarde.");
  return Buffer.from(hkdfSync("sha256", raw, Buffer.alloc(0), Buffer.from("aimarket-backup-v1"), 32));
}

async function tables(): Promise<string[]> {
  const rows = await db.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`;
  return rows.map((r) => r.tablename);
}

async function migrations(): Promise<string[]> {
  const rows = await db.$queryRaw<{ migration_name: string }[]>`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY migration_name`;
  return rows.map((r) => r.migration_name);
}

const quote = (t: string) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(t)) throw new Error(`nom de table inattendu : ${t}`);
  return `"${t}"`;
};

/** Crée une sauvegarde chiffrée ; renvoie son chemin, sa taille et le nombre de lignes. */
export async function createBackup(dir = backupDir()) {
  await mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const tmp = path.join(dir, `aimarket-${stamp}.ndjson.gz.part`);
  const out = path.join(dir, `aimarket-${stamp}${BACKUP_EXT}`);
  const list = (await tables()).filter((t) => t !== "_prisma_migrations");
  const header = { v: 1, createdAt: new Date().toISOString(), migrations: await migrations(), tables: list };
  let rowsCount = 0;

  async function* lines() {
    yield `${JSON.stringify({ header })}\n`;
    for (const t of list) {
      // Par lots de 1000 (ordre physique stable pendant la lecture).
      for (let offset = 0; ; offset += 1000) {
        const batch = await db.$queryRawUnsafe<{ r: unknown }[]>(`SELECT to_jsonb(x) AS r FROM ${quote(t)} x ORDER BY ctid LIMIT 1000 OFFSET ${offset}`);
        for (const b of batch) {
          rowsCount++;
          yield `${JSON.stringify({ t, r: b.r })}\n`;
        }
        if (batch.length < 1000) break;
      }
    }
  }
  try {
    await pipeline(Readable.from(lines()), createGzip(), createWriteStream(tmp));
    await encryptFile(tmp, out, backupKey());
  } finally {
    await rm(tmp, { force: true });
  }
  return { file: out, size: (await stat(out)).size, rows: rowsCount, tables: list.length };
}

/** Garde les KEEP sauvegardes les plus récentes. */
export async function pruneBackups(dir = backupDir(), keep = KEEP) {
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith(BACKUP_EXT)).sort();
  const old = files.slice(0, Math.max(0, files.length - keep));
  for (const f of old) await rm(path.join(dir, f), { force: true });
  return old.length;
}

/** Worker : une sauvegarde par jour au plus (désactivable : BACKUPS_ENABLED=false). */
export async function dailyBackup(): Promise<number> {
  if (process.env.BACKUPS_ENABLED === "false") return 0;
  const dir = backupDir();
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith(BACKUP_EXT)).sort();
  const last = files.at(-1);
  if (last) {
    const age = Date.now() - (await stat(path.join(dir, last))).mtimeMs;
    if (age < 23 * 3600_000) return 0;
  }
  await createBackup(dir);
  await pruneBackups(dir);
  return 1;
}

/**
 * Restaure une sauvegarde : TOUTES les données actuelles sont remplacées, dans une seule transaction
 * (rien n'est modifié en cas d'erreur). Refusé si le schéma de la base diffère de celui de la sauvegarde.
 */
export async function restoreBackup(file: string) {
  const plain = `${file}.restore.gz`;
  await decryptFile(file, plain, backupKey());
  try {
    const rl = readline.createInterface({ input: createReadStream(plain).pipe(createGunzip()), crlfDelay: Infinity });
    type Header = { v: number; migrations: string[]; tables: string[] };
    let header: Header | null = null as Header | null;
    const byTable = new Map<string, unknown[]>();
    for await (const line of rl) {
      if (!line) continue;
      const o = JSON.parse(line) as { header?: Header; t?: string; r?: unknown };
      if (o.header) header = o.header;
      else if (o.t) {
        if (!byTable.has(o.t)) byTable.set(o.t, []);
        byTable.get(o.t)!.push(o.r);
      }
    }
    if (!header || header.v !== 1) throw new Error("sauvegarde illisible");
    const current = await migrations();
    if (createHash("sha256").update(current.join()).digest("hex") !== createHash("sha256").update(header.migrations.join()).digest("hex")) {
      throw new Error("schéma différent : appliquez les mêmes migrations que la sauvegarde avant de la restaurer");
    }
    const list = (await tables()).filter((t) => t !== "_prisma_migrations");
    let restored = 0;
    await db.$transaction(
      async (tx) => {
        // Contraintes de clés étrangères suspendues le temps du rechargement (rôle de réplication).
        await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
        await tx.$executeRawUnsafe(`TRUNCATE ${list.map(quote).join(", ")}`);
        for (const [t, rows] of byTable) {
          if (!list.includes(t)) throw new Error(`table inconnue dans la sauvegarde : ${t}`);
          for (let i = 0; i < rows.length; i += 500) {
            const chunk = rows.slice(i, i + 500);
            await tx.$executeRawUnsafe(`INSERT INTO ${quote(t)} SELECT * FROM jsonb_populate_recordset(NULL::${quote(t)}, $1::jsonb)`, JSON.stringify(chunk));
            restored += chunk.length;
          }
        }
      },
      { timeout: 10 * 60_000, maxWait: 60_000 },
    );
    return { rows: restored, tables: byTable.size };
  } finally {
    await rm(plain, { force: true });
  }
}
