import "dotenv/config";
import { open, stat } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import { AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand, HeadObjectCommand, PutObjectCommand, S3Client, UploadPartCommand } from "@aws-sdk/client-s3";
import { storagePath } from "../src/server/packages/common";
import { s3Enabled } from "../src/server/packages/blob";

const PART = 64 * 1024 * 1024;
const dry = process.argv.includes("--dry-run");

const bucket = process.env.S3_BUCKET ?? "";
const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT || "https://gateway.storjshare.io",
  region: process.env.S3_REGION || "us-1",
  forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "", secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "" },
});
const db = new PrismaClient();

async function remoteSize(key: string) {
  return s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key })).then((r) => r.ContentLength ?? 0, () => null);
}

async function upload(key: string, file: string, size: number) {
  const fh = await open(file, "r");
  try {
    if (size < PART) {
      const buf = Buffer.alloc(size);
      await fh.read(buf, 0, size, 0);
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: buf, ContentType: "application/octet-stream" }));
      return;
    }
    const { UploadId } = await s3.send(new CreateMultipartUploadCommand({ Bucket: bucket, Key: key, ContentType: "application/octet-stream" }));
    const parts: { PartNumber: number; ETag: string }[] = [];
    try {
      for (let offset = 0, n = 1; offset < size; offset += PART, n++) {
        const len = Math.min(PART, size - offset);
        const buf = Buffer.alloc(len);
        await fh.read(buf, 0, len, offset);
        const r = await s3.send(new UploadPartCommand({ Bucket: bucket, Key: key, UploadId, PartNumber: n, Body: buf }));
        parts.push({ PartNumber: n, ETag: r.ETag! });
        process.stdout.write(`\r   ${Math.round(((offset + len) / size) * 100)} %`);
      }
      process.stdout.write("\n");
      await s3.send(new CompleteMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId, MultipartUpload: { Parts: parts } }));
    } catch (e) {
      await s3.send(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId })).catch(() => undefined);
      throw e;
    }
  } finally {
    await fh.close();
  }
}

async function main() {
  if (!s3Enabled()) throw new Error("S3 non configuré (S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY) : rien à copier.");
  const files = await db.packageFile.findMany({
    where: { hosting: "PLATFORM", storageKey: { not: null } },
    select: { storageKey: true, path: true, encryptedSize: true, uploadedBytes: true, package: { select: { status: true, product: { select: { name: true } } } } },
  });
  let copied = 0;
  let skipped = 0;
  let missing = 0;
  for (const f of files) {
    const key = f.storageKey!;
    const label = `${f.package.product.name} · ${f.path}`;
    const expected = Number(f.encryptedSize);
    if (f.uploadedBytes !== f.encryptedSize) {
      skipped++;
      continue;
    }
    if ((await remoteSize(key)) === expected) {
      skipped++;
      continue;
    }
    const local = await stat(storagePath(key)).catch(() => null);
    if (!local || local.size !== expected) {
      console.log(`introuvable sur ce disque : ${label}`);
      missing++;
      continue;
    }
    console.log(`${dry ? "à copier" : "copie"} : ${label} (${(expected / 2 ** 20).toFixed(0)} Mo)`);
    if (dry) continue;
    await upload(key, storagePath(key), expected);
    if ((await remoteSize(key)) !== expected) throw new Error(`taille différente après copie : ${label}`);
    copied++;
  }
  console.log(`copiés : ${copied} · déjà en place ou incomplets : ${skipped} · introuvables : ${missing}`);
  await db.$disconnect();
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await db.$disconnect();
  process.exit(1);
});
