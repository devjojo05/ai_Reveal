/**
 * Sauvegarde et restauration de la base (chiffrées avec une clé dérivée d'ENCRYPTION_KEY).
 *
 *   npm run db:backup                          crée une sauvegarde dans .data/backups (BACKUP_DIR)
 *   npm run db:restore -- <fichier.aimbak> --yes   REMPLACE toutes les données par celles de la sauvegarde
 *
 * Le worker fait aussi une sauvegarde par jour et garde les 14 dernières (BACKUPS_ENABLED=false pour désactiver).
 * Gardez une copie hors de cette machine, et conservez ENCRYPTION_KEY : sans elle, la sauvegarde est illisible.
 */
import "dotenv/config";
import { db } from "@/server/db";
import { createBackup, pruneBackups, restoreBackup } from "@/server/backup";

async function main() {
  const [mode, file] = process.argv.slice(2);
  if (mode === "restore") {
    if (!file || !process.argv.includes("--yes")) {
      console.error("Usage : npm run db:restore -- <fichier.aimbak> --yes   (remplace TOUTES les données actuelles)");
      process.exit(1);
    }
    const r = await restoreBackup(file);
    console.log(`✔ ${r.rows} ligne(s) restaurée(s) dans ${r.tables} table(s).`);
  } else {
    const r = await createBackup();
    const pruned = await pruneBackups();
    console.log(`✔ Sauvegarde chiffrée : ${r.file} (${Math.round(r.size / 1024)} Ko, ${r.rows} lignes, ${r.tables} tables)${pruned ? ` · ${pruned} ancienne(s) supprimée(s)` : ""}`);
  }
  await db.$disconnect();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
