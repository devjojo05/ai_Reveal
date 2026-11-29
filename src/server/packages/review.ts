import { db } from "../db";
import { audit } from "../audit";
import { signDocument, type ManifestVariant, type PackageManifest } from "@/lib/packages/signing";
import { PackageError, requireSigningKey } from "./common";
import { deleteStoredFiles } from "./packages";

/**
 * Décisions sur les paquets. La vérification automatique valide elle-même les paquets qui passent
 * tous les contrôles (acteur « système ») ; un administrateur tranche les paquets mis en attente et
 * peut, en plus, vérifier manuellement une version publiée (badge vert au lieu d'orange).
 * À la validation, la plateforme signe le manifeste (contenu exact, moteur, permissions, variantes) :
 * l'app de bureau n'exécute que des paquets signés, et refuse un fichier dont l'empreinte diffère.
 */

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
  files: { id: string; path: string; role: "MODEL" | "CODE" | "ASSET"; size: bigint; encryptedSize: bigint; chunkSize: number; sha256Plain: string; sha256Encrypted: string; hosting: "PLATFORM" | "EXTERNAL"; url: string | null }[];
};

/** Variantes signées : une par fichier GGUF, avec les ressources mesurées par la vérification. */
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
      sha256Plain: f.sha256Plain, sha256Encrypted: f.sha256Encrypted, hosting: f.hosting, url: f.url,
    })),
    ...(variants ? { variants } : {}),
    approvedAt: approvedAt.toISOString(),
  };
}

/**
 * Valide et signe un paquet. actorId null : décision de la vérification automatique.
 * Validé par un administrateur (paquet mis en attente), la version est aussi « vérifiée manuellement ».
 */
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
    // La version validée devient la version active : les acheteurs la reçoivent à la prochaine synchronisation.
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

/** Relance la vérification automatique (après un changement de configuration du serveur, par exemple). */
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

/**
 * Vérification manuelle d'une version déjà validée automatiquement : un administrateur a examiné
 * le contenu ; le badge passe d'orange à vert. Annulable (retour à orange).
 */
export async function setManualVerification(actorId: string, versionId: string, verified: boolean) {
  const version = await db.productVersion.findUnique({ where: { id: versionId }, include: { package: { select: { status: true } } } });
  if (!version) throw new PackageError("version_not_found", 404);
  if (version.package && version.package.status !== "APPROVED") throw new PackageError("package_not_approved", 409);
  await db.productVersion.update({ where: { id: versionId }, data: verified ? { manualVerifiedAt: new Date(), manualVerifiedById: actorId } : { manualVerifiedAt: null, manualVerifiedById: null } });
  await audit({ action: verified ? "admin.version_verified" : "admin.version_unverified", actorId, targetType: "version", targetId: versionId, metadata: { productId: version.productId } });
  return { verified };
}

/** Retrait d'un paquet déjà validé (problème découvert après coup) : les apps le désactivent à la synchronisation. */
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
  // Plus distribué : les fichiers hébergés par la plateforme sont supprimés (les apps suppriment leur copie à la synchronisation).
  await deleteStoredFiles(packageId);
  return { status: "REVOKED" as const };
}
