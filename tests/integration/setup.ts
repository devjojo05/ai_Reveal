/**
 * Les tests d'intégration tournent sur une vraie base PostgreSQL dédiée
 * (TEST_DATABASE_URL), vidée avant chaque test. Prérequis :
 *   npm run db:start   (dans un autre terminal)
 */
import { config } from "dotenv";
import { beforeEach } from "vitest";
import { generateSigningKeyPair } from "@/lib/packages/signing";

config();
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("TEST_DATABASE_URL manquant dans .env");
if (testUrl === process.env.DATABASE_URL) throw new Error("TEST_DATABASE_URL doit être différent de DATABASE_URL");
process.env.DATABASE_URL = testUrl;
// Pas de SMTP pendant les tests : les e-mails sont journalisés, jamais envoyés.
process.env.SMTP_HOST = "";
(process.env as Record<string, string>).NODE_ENV = "test";
// Clé de signature des paquets propre aux tests si .env n'en contient pas.
if (!process.env.PACKAGE_SIGNING_KEY) process.env.PACKAGE_SIGNING_KEY = generateSigningKeyPair().privateKey;
process.env.PACKAGE_DIR = process.env.TEST_PACKAGE_DIR || ".data/test-packages";
// Fichiers de test minuscules : marge d'espace disque réduite (5 Go par défaut en production).
process.env.MIN_FREE_DISK_GB ??= "0.5";

beforeEach(async () => {
  const { db } = await import("@/server/db");
  const tables = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length) {
    await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} CASCADE`);
  }
});
