import { db } from "../db";
import { audit } from "../audit";
import { signDocument, type ManifestVariant, type PackageManifest } from "@/lib/packages/signing";
import { PackageError, requireSigningKey } from "./common";
import { deleteStoredFiles } from "./packages";

export async function listPackagesForReview() {
  return db.modelPackage.findMany({
    where: { status: { in: ["IN_REVIEW", "CHECKING"] } },
    orderBy: { createdAt: "asc" },
    include: {
      version: { select: { version: true, changelog: true } },
      product: { select: { id: true, name: true, slug: true, status: true, creator: { select: { handle: true, displayName: true } } } },
      files: { select: { path: true, role: true, size: true, hosting: true, url: true } },
    },
    take: 100,
  });
}

type ManifestSource = {
  id: string; productId: string; runtime: "LLAMA_CPP" | "WEB"; config: unknown; metadata?: unknown;
  product: { slug: string; name: string }; version: { version: string };
  files: { id: string; path: string; role: "MODEL" | "CODE" | "ASSET"; size: bigint; encryptedSize: bigint; chunkSize: number; sha256Plain: string; sha256Encrypted: string; hosting: "PLATFORM" | "EXTERNAL" | "SOURCE"; url: string | null; source?: unknown }[];
};

function manifestVariants(pkg: ManifestSource): ManifestVariant[] | undefined {
  if (pkg.runtime !== "LLAMA_CPP") return undefined;
  const models = pkg.files.filter((f) => f.role === "MODEL").sort((a, b) => a.path.localeCompare(b.path));
  const measured = ((pkg.metadata ?? {}) as { variants?: { fileId: string; minRamGb: number | null; minVramGb: number | null; quantization: string | null }[] }).variants ?? [];
  const declared = ((pkg.config ?? {}) as { variants?: { file: string; label: string }[] }).variants ?? [];
  return models.map((f) => {
    const m = measured.find((v) => v.fileId === f.id);
    return {
      fileId: f.id,
      label: declared.find((d) => d.file === f.path)?.label ?? f.path.replace(/\.gguf$/i, ""),
      sizeBytes: f.size.toString(),
      quantization: m?.quantization ?? null,
      minRamGb: m?.minRamGb ?? null,
      minVramGb: m?.minVramGb ?? null,
    };
  });
}

export function buildManifest(pkg: ManifestSource, approvedAt: Date): PackageManifest {
  const variants = manifestVariants(pkg);
  return {
    v: 1,
    packageId: pkg.id,
    productId: pkg.productId,
    productSlug: pkg.product.slug,
    productName: pkg.product.name,
    version: pkg.version.version,
    runtime: pkg.runtime,
    config: (pkg.config ?? {}) as Record<string, unknown>,
    files: [...pkg.files].sort((a, b) => a.path.localeCompare(b.path)).map((f) => ({
      id: f.id, path: f.path, role: f.role, size: f.size.toString(), encryptedSize: f.encryptedSize.toString(), chunkSize: f.chunkSize,
      sha256Plain: f.sha256Plain, sha256Encrypted: f.sha256Encrypted, hosting: f.hosting, url: f.url, ...(f.hosting === "SOURCE" ? { source: f.source } : {}),
    })),
    ...(variants ? { variants } : {}),
    approvedAt: approvedAt.toISOString(),
  };
}

export async function approvePackage(actorId: string | null, packageId: string, note?: string) {
  const { key } = requireSigningKey();
  const pkg = await db.modelPackage.findUnique({ where: { id: packageId }, include: { files: true, version: true, product: true } });
  if (!pkg) throw new PackageError("package_not_found", 404);
  if (pkg.status !== "IN_REVIEW") throw new PackageError("package_not_in_review", 409);
  const approvedAt = new Date();
  const { payload, signature } = signDocument("package", buildManifest(pkg, approvedAt), key);

  await db.$transaction(async (tx) => {
    const { count } = await tx.modelPackage.updateMany({
      where: { id: pkg.id, status: "IN_REVIEW" },
      data: { status: "APPROVED", signedManifest: payload, signature, reviewNote: note ?? null, reviewedById: actorId, reviewedAt: approvedAt },
    });
    if (count !== 1) throw new PackageError("package_not_in_review", 409);
    await tx.productVersion.updateMany({ where: { productId: pkg.productId, status: "ACTIVE", NOT: { id: pkg.versionId } }, data: { status: "ARCHIVED" } });
    await tx.productVersion.update({
      where: { id: pkg.versionId },
      data: { status: "ACTIVE", ...(actorId ? { manualVerifiedAt: approvedAt, manualVerifiedById: actorId } : {}) },
    });
    await tx.product.update({ where: { id: pkg.productId }, data: { activeVersionId: pkg.versionId } });
    await audit({ action: actorId ? "admin.package_approved" : "review.package_approved", actorId, targetType: "package", targetId: pkg.id, metadata: { version: pkg.version.version, automatic: !actorId } }, tx);
  });
  return { status: "APPROVED" as const };
}

export async function rejectPackage(actorId: string, packageId: string, note: string) {
  if (!note?.trim()) throw new PackageError("reason_required");
  const pkg = await db.modelPackage.findUnique({ where: { id: packageId } });
  if (!pkg) throw new PackageError("package_not_found", 404);
  if (pkg.status !== "IN_REVIEW" && pkg.status !== "CHECK_FAILED") throw new PackageError("package_not_in_review", 409);
  await db.modelPackage.update({ where: { id: packageId }, data: { status: "REJECTED", reviewNote: note.trim(), reviewedById: actorId, reviewedAt: new Date() } });
  await deleteStoredFiles(packageId);
  await audit({ action: "admin.package_rejected", actorId, targetType: "package", targetId: packageId, metadata: { note: note.trim() } });
  return { status: "REJECTED" as const };
}

export async function recheckPackage(actorId: string, packageId: string) {
  const { count } = await db.modelPackage.updateMany({
    where: { id: packageId, status: { in: ["IN_REVIEW", "CHECK_FAILED"] } },
    data: { status: "CHECKING", checkStartedAt: null, checks: [], reviewNote: null },
  });
  if (count !== 1) throw new PackageError("package_not_in_review", 409);
  await audit({ action: "admin.package_rechecked", actorId, targetType: "package", targetId: packageId });
  const { runPackageChecks } = await import("./checks");
  void runPackageChecks(packageId).catch((e) => console.error(JSON.stringify({ level: "error", scope: "package-checks", packageId, error: e instanceof Error ? e.message : String(e) })));
  return { status: "CHECKING" as const };
}

export async function setManualVerification(actorId: string, versionId: string, verified: boolean) {
  const version = await db.productVersion.findUnique({ where: { id: versionId }, include: { package: { select: { status: true } } } });
  if (!version) throw new PackageError("version_not_found", 404);
  if (version.package && version.package.status !== "APPROVED") throw new PackageError("package_not_approved", 409);
  await db.productVersion.update({ where: { id: versionId }, data: verified ? { manualVerifiedAt: new Date(), manualVerifiedById: actorId } : { manualVerifiedAt: null, manualVerifiedById: null } });
  await audit({ action: verified ? "admin.version_verified" : "admin.version_unverified", actorId, targetType: "version", targetId: versionId, metadata: { productId: version.productId } });
  return { verified };
}

export async function revokePackage(actorId: string, packageId: string, reason: string) {
  if (!reason?.trim()) throw new PackageError("reason_required");
  const pkg = await db.modelPackage.findUnique({ where: { id: packageId }, include: { product: true } });
  if (!pkg) throw new PackageError("package_not_found", 404);
  if (pkg.status !== "APPROVED") throw new PackageError("package_not_approved", 409);
  await db.$transaction(async (tx) => {
    await tx.modelPackage.update({ where: { id: packageId }, data: { status: "REVOKED", reviewNote: reason.trim(), reviewedById: actorId, reviewedAt: new Date() } });
    await tx.productVersion.update({ where: { id: pkg.versionId }, data: { status: "ARCHIVED", manualVerifiedAt: null, manualVerifiedById: null } });
    if (pkg.product.activeVersionId === pkg.versionId) await tx.product.update({ where: { id: pkg.productId }, data: { activeVersionId: null } });
    await audit({ action: "admin.package_revoked", actorId, targetType: "package", targetId: packageId, metadata: { reason: reason.trim() } }, tx);
  });
  await deleteStoredFiles(packageId);
  return { status: "REVOKED" as const };
}
