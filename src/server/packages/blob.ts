import { createReadStream } from "node:fs";
import { mkdir, open, rm, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { packageDir, storagePath } from "./common";

export interface S3Upload { uploadId: string; parts: { n: number; etag: string }[] }

let client: S3Client | null = null;

export const s3Enabled = () => Boolean(process.env.S3_BUCKET && process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY);

function s3() {
  client ??= new S3Client({
    endpoint: process.env.S3_ENDPOINT || "https://gateway.storjshare.io",
    region: process.env.S3_REGION || "us-1",
    forcePathStyle: true,
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
  });
  return client;
}
const bucket = () => process.env.S3_BUCKET!;

async function readAll(body: ReadableStream<Uint8Array>, max: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let n = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) throw new Error("too_large");
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, n);
}

export async function writePart(storageKey: string, offset: bigint, body: ReadableStream<Uint8Array>, declaredLength: number, upload: S3Upload | null, last: boolean): Promise<{ written: number; upload: S3Upload | null }> {
  if (s3Enabled()) {
    const data = await readAll(body, declaredLength);
    if (data.length !== declaredLength) return { written: data.length, upload };
    if (!last && data.length < 5 * 1024 * 1024) throw new Error("too_small");
    let up = upload;
    if (!up) {
      const r = await s3().send(new CreateMultipartUploadCommand({ Bucket: bucket(), Key: storageKey, ContentType: "application/octet-stream" }));
      up = { uploadId: r.UploadId!, parts: [] };
    }
    const n = up.parts.length + 1;
    const r = await s3().send(new UploadPartCommand({ Bucket: bucket(), Key: storageKey, UploadId: up.uploadId, PartNumber: n, Body: data }));
    up = { uploadId: up.uploadId, parts: [...up.parts, { n, etag: r.ETag! }] };
    if (last) {
      await s3().send(new CompleteMultipartUploadCommand({ Bucket: bucket(), Key: storageKey, UploadId: up.uploadId, MultipartUpload: { Parts: up.parts.map((p) => ({ PartNumber: p.n, ETag: p.etag })) } }));
    }
    return { written: data.length, upload: up };
  }
  await mkdir(packageDir(), { recursive: true });
  const fh = await open(storagePath(storageKey), offset === 0n ? "w" : "r+");
  let written = 0;
  try {
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (written + value.byteLength > declaredLength) throw new Error("too_large");
      await fh.write(value, 0, value.byteLength, Number(offset) + written);
      written += value.byteLength;
    }
  } finally {
    await fh.close();
  }
  return { written, upload: null };
}

async function onlyOnDisk(storageKey: string) {
  if (!(await stat(storagePath(storageKey)).catch(() => null))) return false;
  return s3().send(new HeadObjectCommand({ Bucket: bucket(), Key: storageKey })).then(() => false, () => true);
}

export async function* readBlob(storageKey: string): AsyncGenerator<Buffer> {
  if (s3Enabled() && !(await onlyOnDisk(storageKey))) {
    const r = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: storageKey }));
    for await (const chunk of r.Body as Readable) yield chunk as Buffer;
    return;
  }
  for await (const chunk of createReadStream(storagePath(storageKey), { highWaterMark: 1 << 20 })) yield chunk as Buffer;
}

export async function downloadUrl(storageKey: string): Promise<string | null> {
  if (!s3Enabled() || (await onlyOnDisk(storageKey))) return null;
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: storageKey }), { expiresIn: 600 });
}

export async function removeBlob(storageKey: string, upload?: S3Upload | null) {
  if (s3Enabled()) {
    if (upload) await s3().send(new AbortMultipartUploadCommand({ Bucket: bucket(), Key: storageKey, UploadId: upload.uploadId })).catch(() => undefined);
    await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: storageKey })).catch(() => undefined);
    return;
  }
  await rm(storagePath(storageKey), { force: true });
}
