import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { createBackup, dailyBackup, pruneBackups, restoreBackup } from "@/server/backup";
import { makeCreator, makePlan, makeProduct, makeUser } from "./factory";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "aim-backup-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("sauvegardes de la base", () => {
  it("chiffrées ; la restauration remet toutes les données à l'identique", async () => {
    const buyer = await makeUser();
    const { user, creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { priceAmount: 9_900_000n, features: ["a", "b"] });
    await db.product.update({ where: { id: product.id }, data: { tags: ["x", "y"], delivery: "LOCAL" } });

    const b = await createBackup(dir);
    expect(b.rows).toBeGreaterThan(5);
    // Le fichier ne contient rien de lisible : ni e-mail, ni nom de produit.
    const raw = await readFile(b.file);
    expect(raw.subarray(0, 8).toString()).toBe("AIMENC01");
    expect(raw.includes(Buffer.from(buyer.email!))).toBe(false);
    expect(() => gunzipSync(raw)).toThrow();

    // Changements après la sauvegarde…
    await db.product.delete({ where: { id: product.id } });
    await db.user.delete({ where: { id: buyer.id } });
    const intruder = await makeUser();

    // … annulés par la restauration.
    const r = await restoreBackup(b.file);
    expect(r.rows).toBe(b.rows);
    expect(await db.user.findUnique({ where: { id: intruder.id } })).toBeNull();
    expect((await db.user.findUniqueOrThrow({ where: { id: buyer.id } })).email).toBe(buyer.email);
    const p = await db.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(p.tags).toEqual(["x", "y"]);
    expect(p.delivery).toBe("LOCAL");
    const pl = await db.plan.findUniqueOrThrow({ where: { id: plan.id } });
    expect(pl.priceAmount).toBe(9_900_000n);
    expect(pl.features).toEqual(["a", "b"]);
    expect((await db.creatorProfile.findUniqueOrThrow({ where: { userId: user.id } })).id).toBe(creator.id);
  });

  it("illisible sans la bonne clé ; une par jour au plus ; les plus anciennes sont supprimées", async () => {
    const b = await createBackup(dir);
    const key = process.env.ENCRYPTION_KEY;
    process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
    try {
      await expect(restoreBackup(b.file)).rejects.toThrow();
    } finally {
      process.env.ENCRYPTION_KEY = key;
    }
    process.env.BACKUP_DIR = dir;
    try {
      expect(await dailyBackup()).toBe(0); // une sauvegarde récente existe déjà
    } finally {
      delete process.env.BACKUP_DIR;
    }
    for (let i = 0; i < 3; i++) await createBackup(dir);
    expect(await pruneBackups(dir, 2)).toBeGreaterThanOrEqual(3);
  });
});
