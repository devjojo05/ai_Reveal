import { config } from "dotenv";
import { beforeEach } from "vitest";
import { generateSigningKeyPair } from "@/lib/packages/signing";

config();
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("TEST_DATABASE_URL manquant dans .env");
if (testUrl === process.env.DATABASE_URL) throw new Error("TEST_DATABASE_URL doit être différent de DATABASE_URL");
process.env.DATABASE_URL = testUrl;
process.env.SMTP_HOST = "";
process.env.S3_BUCKET = "";
(process.env as Record<string, string>).NODE_ENV = "test";
if (!process.env.PACKAGE_SIGNING_KEY) process.env.PACKAGE_SIGNING_KEY = generateSigningKeyPair().privateKey;
process.env.PACKAGE_DIR = process.env.TEST_PACKAGE_DIR || ".data/test-packages";
process.env.MIN_FREE_DISK_GB ??= "0.5";

beforeEach(async () => {
  const { db } = await import("@/server/db");
  const tables = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length) {
    await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} CASCADE`);
  }
});
