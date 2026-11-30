import { mkdir, open, rm } from "node:fs/promises";
import { removeBlob, s3Enabled, writePart, type S3Upload } from "./blob";
import { fileSourceSchema } from "@/lib/packages/source";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import { audit } from "../audit";
import { encryptSecret } from "../crypto/secrets";
import { generateToken } from "../crypto/tokens";
import { ownedProduct } from "../studio/studio";
import { encryptedSizeOf, MAX_CHUNK_SIZE, MIN_CHUNK_SIZE } from "@/lib/packages/format";
import { assertDiskSpace, MAX_FILE_SIZE, MAX_UPLOAD_PART, PackageError, packageDir, storagePath } from "./common";
import { rateLimit } from "../rate-limit";
import { getSetting } from "../settings";

export const RUNTIMES = ["LLAMA_CPP", "WEB"] as const;

const sha256 = z.string().regex(/^[0-9a-f]{64}$/, "hash_invalid");
const bigSize = z.union([z.string().regex(/^\d{1,15}$/), z.number().int().nonnegative()]).transform((v) => BigInt(v));
const filePath = z
  .string()
  .regex(/^[A-Za-z0-9._-]{1,120}(\/[A-Za-z0-9._-]{1,120}){0,4}$/, "path_invalid")
  .refine((p) => !p.split("/").some((s) => s === "." || s === ".."), "path_invalid");

const fileSchema = z
  .object({
    path: filePath,
    role: z.enum(["MODEL", "CODE", "ASSET"]),
    size: bigSize,
    encryptedSize: bigSize,
    chunkSize: z.number().int().min(MIN_CHUNK_SIZE).max(MAX_CHUNK_SIZE),
    sha256Plain: sha256,
    sha256Encrypted: sha256,
    hosting: z.enum(["PLATFORM", "EXTERNAL", "SOURCE"]),
    url: z.string().trim().url("url_invalid").max(2000).optional(),
    source: fileSourceSchema.optional(),
  })
  .strict()
  .superRefine((f, ctx) => {
    if (f.size > MAX_FILE_SIZE) ctx.addIssue({ code: "custom", path: ["size"], message: "file_too_large" });
    if (f.hosting === "SOURCE") {
      if (!f.source) ctx.addIssue({ code: "custom", path: ["source"], message: "source_required" });
      if (f.encryptedSize !== f.size || f.sha256Encrypted !== f.sha256Plain) ctx.addIssue({ code: "custom", path: ["encryptedSize"], message: "size_inconsistent" });
      if (f.url) ctx.addIssue({ code: "custom", path: ["url"], message: "url_not_allowed" });
      return;
    }
    if (f.source) ctx.addIssue({ code: "custom", path: ["source"], message: "source_not_allowed" });
    if (f.encryptedSize !== encryptedSizeOf(f.size, f.chunkSize)) ctx.addIssue({ code: "custom", path: ["encryptedSize"], message: "size_inconsistent" });
    if (f.hosting === "EXTERNAL" && !f.url?.startsWith("https://") && !(process.env.ALLOW_PRIVATE_URLS === "true" && f.url?.startsWith("http://"))) ctx.addIssue({ code: "custom", path: ["url"], message: "https_required" });
    if (f.hosting === "PLATFORM" && f.url) ctx.addIssue({ code: "custom", path: ["url"], message: "url_not_allowed" });
  });

export const cardSchema = z
  .object({
    license: z.string().trim().min(1).max(80),
    licenseUrl: z.string().trim().url("url_invalid").max(500).optional(),
    baseModel: z.string().trim().max(120).optional(),
    languages: z.array(z.string().trim().min(2).max(20)).max(30).optional(),
    intendedUse: z.string().max(2000).optional(),
    limitations: z.string().max(2000).optional(),
    trainingData: z.string().max(2000).optional(),
  })
  .strict();

export const ADJUSTABLE = ["temperature", "topP", "topK", "minP", "repeatPenalty", "maxTokens", "seed", "systemPrompt"] as const;

const starters = z.array(z.string().trim().min(1).max(200)).max(6);

const jsonSchemaValue = z
  .record(z.string(), z.unknown())
  .refine((v) => JSON.stringify(v).length <= 20_000, "json_schema_too_large")
  .refine((v) => v.type === "object" || v.type === "array" || Array.isArray(v.oneOf) || Array.isArray(v.anyOf) || Array.isArray(v.enum), "json_schema_invalid");

export const llamaConfigSchema = z
  .object({
    contextSize: z.number().int().min(512).max(262_144).optional(),
    systemPrompt: z.string().max(20_000).optional(),
    temperature: z.number().min(0).max(2).optional(),
    topP: z.number().min(0).max(1).optional(),
    topK: z.number().int().min(1).max(1000).optional(),
    minP: z.number().min(0).max(1).optional(),
    repeatPenalty: z.number().min(1).max(2).optional(),
    maxTokens: z.number().int().min(1).max(32_768).optional(),
    seed: z.number().int().min(0).max(2_147_483_647).optional(),
    stop: z.array(z.string().min(1).max(50)).max(8).optional(),
    userAdjustable: z.array(z.enum(ADJUSTABLE)).max(ADJUSTABLE.length).optional(),
    presets: z
      .array(z.object({ id: z.string().regex(/^[a-z0-9-]{1,32}$/, "preset_id_invalid"), label: z.string().trim().min(1).max(60), systemPrompt: z.string().max(20_000), temperature: z.number().min(0).max(2).optional() }).strict())
      .max(12)
      .optional(),
    starters: starters.optional(),
    jsonSchema: jsonSchemaValue.optional(),
    variants: z.array(z.object({ file: filePath, label: z.string().trim().min(1).max(60), description: z.string().max(200).optional() }).strict()).max(8).optional(),
    card: cardSchema.optional(),
    minRamGb: z.number().min(0).max(1024).optional(),
    minVramGb: z.number().min(0).max(256).optional(),
  })
  .strict()
  .superRefine((c, ctx) => {
    const ids = (c.presets ?? []).map((p) => p.id);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", path: ["presets"], message: "preset_duplicate" });
    const files = (c.variants ?? []).map((v) => v.file.toLowerCase());
    if (new Set(files).size !== files.length) ctx.addIssue({ code: "custom", path: ["variants"], message: "variant_duplicate" });
    const labels = (c.variants ?? []).map((v) => v.label.toLowerCase());
    if (new Set(labels).size !== labels.length) ctx.addIssue({ code: "custom", path: ["variants"], message: "variant_label_duplicate" });
  });

export const webConfigSchema = z
  .object({
    entry: z.string().regex(/^[A-Za-z0-9._-]+\.m?js$/, "entry_invalid").default("index.js"),
    input: z.enum(["text", "messages", "image", "audio"]).default("text"),
    output: z.enum(["text", "image", "audio", "json"]).default("text"),
    gpu: z.boolean().default(false),
    starters: starters.optional(),
    card: cardSchema.optional(),
    minRamGb: z.number().min(0).max(1024).optional(),
    minVramGb: z.number().min(0).max(256).optional(),
  })
  .strict();

const createSchema = z
  .object({
    version: z.string().trim().regex(/^\d+\.\d+(\.\d+)?$/, "version_invalid"),
    changelog: z.string().max(5000).optional(),
    runtime: z.enum(RUNTIMES),
    config: z.record(z.string(), z.unknown()).default({}),
    contentKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/, "key_invalid"),
    files: z.array(fileSchema).min(1).max(50),
    replace: z.boolean().optional(),
  })
  .strict();

function parse<T extends z.ZodType>(schema: T, raw: unknown): z.infer<T> {
  const r = schema.safeParse(raw);
  if (!r.success) {
    const details: Record<string, string> = {};
    for (const i of r.error.issues) details[i.path.join(".") || "_"] ??= i.message;
    throw new PackageError("validation", 422, details);
  }
  return r.data;
}

function validateRuntime(runtime: (typeof RUNTIMES)[number], config: unknown, files: z.infer<typeof fileSchema>[]) {
  const paths = new Set<string>();
  for (const f of files) {
    if (paths.has(f.path.toLowerCase())) throw new PackageError("validation", 422, { files: "duplicate_path" });
    paths.add(f.path.toLowerCase());
  }
  if (runtime === "LLAMA_CPP") {
    const models = files.filter((f) => f.role === "MODEL");
    if (models.length < 1 || models.length > 8 || models.some((m) => !m.path.toLowerCase().endsWith(".gguf"))) throw new PackageError("validation", 422, { files: "gguf_models_required" });
    if (files.some((f) => f.role === "CODE")) throw new PackageError("validation", 422, { files: "code_not_allowed_for_llama" });
    const cfg = parse(llamaConfigSchema, config);
    if (cfg.variants?.length) {
      const declared = new Set(cfg.variants.map((v) => v.file));
      if (cfg.variants.length !== models.length || !models.every((m) => declared.has(m.path))) throw new PackageError("validation", 422, { variants: "variants_must_match_models" });
    } else if (models.length > 1) {
      cfg.variants = models.map((m) => ({ file: m.path, label: m.path.replace(/\.gguf$/i, "") }));
    }
    return cfg;
  }
  const cfg = parse(webConfigSchema, config);
  if (!files.some((f) => f.role === "CODE" && f.path === cfg.entry)) throw new PackageError("validation", 422, { files: "entry_file_missing" });
  return cfg;
}

export async function createPackageVersion(userId: string, productId: string, raw: unknown) {
  const { product } = await ownedProduct(userId, productId);
  if (product.delivery !== "LOCAL") throw new PackageError("product_not_local", 409);
  if (product.status === "SUSPENDED") throw new PackageError("product_suspended", 403);
  const limit = await rateLimit(`pkg-create:${userId}`, 30, 3_600_000);
  if (!limit.allowed) throw new PackageError("rate_limited", 429);
  const data = parse(createSchema, raw);
  const config = validateRuntime(data.runtime, data.config, data.files);
  const platformBytes = data.files.filter((f) => f.hosting === "PLATFORM").reduce((n, f) => n + f.encryptedSize, 0n);
  if (platformBytes > 0n) {
    const used = await db.packageFile.aggregate({
      _sum: { encryptedSize: true },
      where: { hosting: "PLATFORM", package: { product: { creatorId: product.creatorId }, status: { notIn: ["REJECTED", "REVOKED"] } } },
    });
    const quotaGb = await getSetting("storage.creator_quota_gb");
    if ((used._sum.encryptedSize ?? 0n) + platformBytes > BigInt(quotaGb) * 1024n ** 3n) throw new PackageError("storage_quota_exceeded", 413, { quotaGb: String(quotaGb) });
    await assertDiskSpace(platformBytes);
  }
  const key = Buffer.from(data.contentKey, "base64url");
  if (key.length !== 32) throw new PackageError("validation", 422, { contentKey: "key_invalid" });
  if (data.replace) await replaceUndistributedVersion(userId, productId, data.version);

  try {
    const pkg = await db.$transaction(async (tx) => {
      const version = await tx.productVersion.create({
        data: { productId, version: data.version, changelog: data.changelog, status: "DRAFT", config: { runtime: data.runtime } },
      });
      return tx.modelPackage.create({
        data: {
          productId,
          versionId: version.id,
          runtime: data.runtime,
          config: config as Prisma.InputJsonValue,
          contentKeyEncrypted: encryptSecret(key.toString("base64")),
          files: {
            create: data.files.map((f) => ({
              path: f.path, role: f.role, size: f.size, encryptedSize: f.encryptedSize, chunkSize: f.chunkSize,
              sha256Plain: f.sha256Plain, sha256Encrypted: f.sha256Encrypted, hosting: f.hosting,
              url: f.hosting === "EXTERNAL" ? f.url! : null,
              storageKey: f.hosting === "PLATFORM" ? `${generateToken(18)}.aimenc` : null,
              source: f.hosting === "SOURCE" ? (f.source as Prisma.InputJsonValue) : undefined,
            })),
          },
        },
      });
    });
    await audit({ action: "studio.package_created", actorId: userId, targetType: "package", targetId: pkg.id, metadata: { version: data.version, runtime: data.runtime, files: data.files.length } });
    return getPackageForOwner(userId, pkg.id);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new PackageError("validation", 422, { version: "version_exists" });
    throw e;
  }
}

const UNDISTRIBUTED = ["UPLOADING", "CHECK_FAILED", "REJECTED"] as const;

async function removeVersion(versionId: string, packageId: string) {
  await deleteStoredFiles(packageId);
  await db.productVersion.delete({ where: { id: versionId } });
}

async function replaceUndistributedVersion(userId: string, productId: string, version: string) {
  const existing = await db.productVersion.findUnique({ where: { productId_version: { productId, version } }, include: { package: { select: { id: true, status: true } } } });
  if (!existing) return;
  if (!existing.package || !(UNDISTRIBUTED as readonly string[]).includes(existing.package.status)) throw new PackageError("validation", 422, { version: "version_exists" });
  await removeVersion(existing.id, existing.package.id);
  await audit({ action: "studio.package_replaced", actorId: userId, targetType: "package", targetId: existing.package.id, metadata: { version } });
}

export async function deletePackageVersion(userId: string, packageId: string) {
  const pkg = await ownedPackage(userId, packageId);
  if (!(UNDISTRIBUTED as readonly string[]).includes(pkg.status)) throw new PackageError("package_distributed", 409);
  await removeVersion(pkg.versionId, pkg.id);
  await audit({ action: "studio.package_deleted", actorId: userId, targetType: "package", targetId: pkg.id, metadata: { version: pkg.version.version } });
  return { deleted: true };
}

export async function listPackageVersions(userId: string, productId: string) {
  const { product } = await ownedProduct(userId, productId);
  const versions = await db.productVersion.findMany({
    where: { productId: product.id },
    orderBy: { createdAt: "desc" },
    include: { package: { select: { id: true, status: true, runtime: true, reviewNote: true, reviewedAt: true, reviewedById: true, createdAt: true, checks: true, metadata: true, _count: { select: { files: true } } } } },
    take: 100,
  });
  const ids = versions.map((v) => v.package?.id).filter((x): x is string => Boolean(x));
  const grants = ids.length ? await db.keyGrant.groupBy({ by: ["packageId", "deviceId"], where: { packageId: { in: ids }, entitlementId: { not: null } } }) : [];
  const installs = new Map<string, number>();
  for (const g of grants) installs.set(g.packageId, (installs.get(g.packageId) ?? 0) + 1);
  const owners = (await db.entitlement.groupBy({ by: ["userId"], where: { productId: product.id, revokedAt: null, OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] } })).length;
  return {
    product: { id: product.id, slug: product.slug, name: product.name, status: product.status, activeVersionId: product.activeVersionId },
    owners,
    devices: new Set(grants.map((g) => g.deviceId)).size,
    versions: versions.map((v) => {
      const checks = (v.package?.checks ?? []) as { status: string }[];
      return {
        id: v.id,
        version: v.version,
        status: v.status,
        active: v.id === product.activeVersionId,
        createdAt: v.createdAt,
        changelog: v.changelog,
        verification: v.package?.status === "APPROVED" || (!v.package && v.status !== "DRAFT") ? (v.manualVerifiedAt ? "manual" : "auto") : null,
        package: v.package
          ? {
              id: v.package.id, status: v.package.status, runtime: v.package.runtime, reviewNote: v.package.reviewNote, reviewedAt: v.package.reviewedAt,
              decidedBy: v.package.reviewedAt ? (v.package.reviewedById ? "admin" : "automatic") : null, files: v.package._count.files,
              checks: { ok: checks.filter((c) => c.status === "ok").length, warning: checks.filter((c) => c.status === "warning").length, failed: checks.filter((c) => c.status === "failed").length, skipped: checks.filter((c) => c.status === "skipped").length },
              installs: installs.get(v.package.id) ?? 0,
            }
          : null,
      };
    }),
  };
}

export async function activatePackageVersion(userId: string, productId: string, version: string) {
  const { product } = await ownedProduct(userId, productId);
  if (product.delivery !== "LOCAL") throw new PackageError("product_not_local", 409);
  const target = await db.productVersion.findUnique({ where: { productId_version: { productId: product.id, version } }, include: { package: { select: { status: true, signature: true } } } });
  if (!target?.package) throw new PackageError("version_not_found", 404);
  if (target.package.status !== "APPROVED" || !target.package.signature) throw new PackageError("package_not_approved", 409);
  if (product.activeVersionId === target.id) return { active: version, changed: false };
  await db.$transaction(async (tx) => {
    await tx.productVersion.updateMany({ where: { productId: product.id, status: "ACTIVE", NOT: { id: target.id } }, data: { status: "ARCHIVED" } });
    await tx.productVersion.update({ where: { id: target.id }, data: { status: "ACTIVE" } });
    await tx.product.update({ where: { id: product.id }, data: { activeVersionId: target.id } });
    await audit({ action: "studio.version_rollback", actorId: userId, targetType: "product", targetId: product.id, metadata: { version } }, tx);
  });
  return { active: version, changed: true };
}

async function ownedPackage(userId: string, packageId: string) {
  const pkg = await db.modelPackage.findUnique({ where: { id: packageId }, include: { files: { orderBy: { path: "asc" } }, version: true, product: { include: { creator: true } } } });
  if (!pkg || pkg.product.creator.userId !== userId) throw new PackageError("package_not_found", 404);
  return pkg;
}

export async function getPackageForOwner(userId: string, packageId: string) {
  const p = await ownedPackage(userId, packageId);
  return {
    id: p.id,
    productId: p.productId,
    version: p.version.version,
    runtime: p.runtime,
    status: p.status,
    config: p.config,
    checks: p.checks,
    metadata: p.metadata,
    reviewNote: p.reviewNote,
    files: p.files.map((f) => ({ id: f.id, path: f.path, role: f.role, hosting: f.hosting, url: f.url, size: f.size, encryptedSize: f.encryptedSize, uploadedBytes: f.uploadedBytes, sha256Plain: f.sha256Plain })),
  };
}

const locks = new Map<string, Promise<unknown>>();
async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(fn);
  locks.set(key, run);
  try {
    return await run;
  } finally {
    if (locks.get(key) === run) locks.delete(key);
  }
}

export async function appendUpload(userId: string, packageId: string, fileId: string, offset: bigint, body: ReadableStream<Uint8Array> | null, declaredLength: number) {
  const pkg = await ownedPackage(userId, packageId);
  const file = pkg.files.find((f) => f.id === fileId);
  if (!file) throw new PackageError("file_not_found", 404);
  if (file.hosting !== "PLATFORM" || !file.storageKey) throw new PackageError("file_not_hosted", 409);
  if (pkg.status !== "UPLOADING") throw new PackageError("package_not_uploading", 409);
  if (!body || !Number.isInteger(declaredLength) || declaredLength <= 0 || declaredLength > MAX_UPLOAD_PART) throw new PackageError("upload_part_invalid", 400);

  const parts = await rateLimit(`pkg-upload:${userId}`, 20_000, 86_400_000);
  if (!parts.allowed) throw new PackageError("rate_limited", 429);
  if (!s3Enabled()) await assertDiskSpace(BigInt(declaredLength));

  return withLock(fileId, async () => {
    const current = await db.packageFile.findUniqueOrThrow({ where: { id: fileId } });
    if (offset !== current.uploadedBytes) throw new PackageError("offset_mismatch", 409, { uploadedBytes: current.uploadedBytes.toString() });
    if (offset + BigInt(declaredLength) > current.encryptedSize) throw new PackageError("upload_too_large", 413);

    const last = offset + BigInt(declaredLength) === current.encryptedSize;
    let result;
    try {
      result = await writePart(current.storageKey!, offset, body, declaredLength, (current.s3Upload as S3Upload | null) ?? null, last);
    } catch (e) {
      if (e instanceof Error && e.message === "too_large") throw new PackageError("upload_part_invalid", 400);
      if (e instanceof Error && e.message === "too_small") throw new PackageError("upload_part_too_small", 400);
      throw e;
    }
    const written = result.written;
    if (written !== declaredLength) throw new PackageError("upload_incomplete", 400, { uploadedBytes: current.uploadedBytes.toString() });
    const next = offset + BigInt(written);
    const { count } = await db.packageFile.updateMany({ where: { id: fileId, uploadedBytes: offset }, data: { uploadedBytes: next, ...(result.upload ? { s3Upload: last ? Prisma.DbNull : (result.upload as unknown as Prisma.InputJsonValue) } : {}) } });
    if (count !== 1) throw new PackageError("offset_mismatch", 409);
    return { uploadedBytes: next, complete: next === current.encryptedSize };
  });
}

export async function finalizePackage(userId: string, packageId: string, opts: { startChecks?: boolean } = {}) {
  const pkg = await ownedPackage(userId, packageId);
  if (pkg.status !== "UPLOADING" && pkg.status !== "CHECK_FAILED") throw new PackageError("package_not_uploading", 409);
  const missing = pkg.files.filter((f) => f.hosting === "PLATFORM" && f.uploadedBytes !== f.encryptedSize);
  if (missing.length) throw new PackageError("upload_incomplete", 409, Object.fromEntries(missing.map((f) => [f.path, f.uploadedBytes.toString()])));
  await db.modelPackage.update({ where: { id: packageId }, data: { status: "CHECKING", checkStartedAt: null, checks: [] } });
  await audit({ action: "studio.package_submitted", actorId: userId, targetType: "package", targetId: packageId });
  const { runPackageChecks } = await import("./checks");
  if (opts.startChecks !== false) void runPackageChecks(packageId).catch((e) => console.error(JSON.stringify({ level: "error", scope: "package-checks", packageId, error: e instanceof Error ? e.message : String(e) })));
  return getPackageForOwner(userId, packageId);
}

export async function deleteStoredFiles(packageId: string) {
  const files = await db.packageFile.findMany({ where: { packageId, hosting: "PLATFORM" } });
  for (const f of files) if (f.storageKey) await removeBlob(f.storageKey, f.s3Upload as S3Upload | null);
}

export async function purgeOrphanPackageFiles(): Promise<number> {
  const { readdir, stat } = await import("node:fs/promises");
  const path = await import("node:path");
  let names: string[];
  try {
    names = await readdir(packageDir());
  } catch {
    return 0;
  }
  const candidates = names.filter((n) => /^[A-Za-z0-9_-]{16,64}\.aimenc$/.test(n));
  if (!candidates.length) return 0;
  const known = new Set((await db.packageFile.findMany({ where: { storageKey: { in: candidates } }, select: { storageKey: true } })).map((f) => f.storageKey));
  let removed = 0;
  for (const name of candidates) {
    if (known.has(name)) continue;
    const info = await stat(path.join(packageDir(), name)).catch(() => null);
    if (info && Date.now() - info.mtimeMs > 86_400_000) {
      await rm(storagePath(name), { force: true });
      removed++;
    }
  }
  return removed;
}
