/**
 * Applique les migrations à la base de développement ET à la base de tests.
 *   npm run db:setup      (PostgreSQL doit tourner : npm run db:start)
 */
import "dotenv/config";
import { execSync } from "node:child_process";

const targets = [
  ["développement", process.env.DATABASE_URL],
  ["tests", process.env.TEST_DATABASE_URL],
] as const;

for (const [name, url] of targets) {
  if (!url) {
    console.warn(`(base de ${name} ignorée : variable absente de .env)`);
    continue;
  }
  console.log(`→ Migrations de la base de ${name}`);
  execSync("npx prisma migrate deploy", { stdio: "inherit", env: { ...process.env, DATABASE_URL: url } });
}
console.log("✔ Bases à jour.");
