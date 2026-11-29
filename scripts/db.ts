/**
 * PostgreSQL embarqué pour le développement local (aucune installation requise).
 *
 *   npm run db:start   → démarre PostgreSQL sur le port 5433 (Ctrl+C pour arrêter)
 *
 * Les données sont conservées dans `.data/postgres`. En production, utilisez un
 * PostgreSQL managé et renseignez simplement DATABASE_URL.
 */
import EmbeddedPostgres from "embedded-postgres";
import fs from "node:fs";
import path from "node:path";

const dataDir = path.resolve(".data/postgres");
const port = 5433;
const user = "aimarket";
const password = "aimarket";

async function main() {
  const firstRun = !fs.existsSync(path.join(dataDir, "PG_VERSION"));
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user,
    password,
    port,
    persistent: true,
    // UTF-8 obligatoire : la plateforme est internationale (toutes langues, émojis).
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
  });

  if (firstRun) {
    console.log("Initialisation du cluster PostgreSQL dans .data/postgres …");
    await pg.initialise();
  }
  await pg.start();

  for (const db of ["aimarket", "aimarket_test"]) {
    try {
      await pg.createDatabase(db);
      console.log(`Base « ${db} » créée.`);
    } catch {
      /* la base existe déjà */
    }
  }

  console.log(`PostgreSQL prêt : postgresql://${user}:${password}@localhost:${port}/aimarket`);
  console.log("Laissez cette fenêtre ouverte. Ctrl+C pour arrêter.");

  const stop = async () => {
    console.log("\nArrêt de PostgreSQL …");
    await pg.stop();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  setInterval(() => {}, 1 << 30);
}

main().catch((err) => {
  console.error("Impossible de démarrer PostgreSQL :", err);
  process.exit(1);
});
