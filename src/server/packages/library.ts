import { z } from "zod";
import { db } from "../db";
import { audit } from "../audit";
import { decryptSecret } from "../crypto/secrets";
import { rateLimit } from "../rate-limit";
import { isDevicePublicKey, keyContext, sealForDevice } from "@/lib/packages/sealed";
import { signDocument, type Licence } from "@/lib/packages/signing";
import { PackageError, requireSigningKey, storagePath } from "./common";

/**
 * Bibliothèque de l'acheteur (app de bureau) : appareils, IA locales possédées, remise des clés.
 * Une licence signée permet l'usage hors ligne jusqu'à `validUntil` (30 jours au plus, ou la fin
 * de l'abonnement) ; l'app la renouvelle quand elle est en ligne. Un remboursement ou un abonnement
 * échu empêche le renouvellement.
 */

export const MAX_DEVICES = 3;
export const LICENCE_MAX_DAYS = 30;
/** Un abonnement terminé reste visible (et ses fichiers conservés) ce nombre de jours, pour être renouvelé. */
export const RENEW_GRACE_DAYS = 60;

const deviceSchema = z.object({
  name: z.string().trim().min(1).max(60).transform((v) => v.replace(/[^\p{L}\p{N} ._@()·-]/gu, "").slice(0, 60) || "Appareil"),
  publicKey: z.string().refine(isDevicePublicKey, "public_key_invalid"),
});

export async function registerDevice(userId: string, raw: unknown) {
  const r = deviceSchema.safeParse(raw);
  if (!r.success) throw new PackageError("validation", 422, { [String(r.error.issues[0]?.path[0] ?? "_")]: r.error.issues[0]?.message ?? "invalid" });
  const { name, publicKey } = r.data;
  const existing = await db.device.findUnique({ where: { userId_publicKey: { userId, publicKey } } });
  if (existing) {
    if (existing.revokedAt) throw new PackageError("device_revoked", 403);
    return db.device.update({ where: { id: existing.id }, data: { name, lastSeenAt: new Date() }, select: { id: true, name: true, createdAt: true } });
  }
  const active = await db.device.count({ where: { userId, revokedAt: null } });
  if (active >= MAX_DEVICES) throw new PackageError("too_many_devices", 409, { max: String(MAX_DEVICES) });
  const device = await db.device.create({ data: { userId, name, publicKey }, select: { id: true, name: true, createdAt: true } });
  await audit({ action: "library.device_registered", actorId: userId, targetType: "device", targetId: device.id, metadata: { name } });
  return device;
}

export async function listDevices(userId: string) {
  return db.device.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, createdAt: true, lastSeenAt: true, revokedAt: true } });
}

export async function revokeDevice(userId: string, deviceId: string) {
  const { count } = await db.device.updateMany({ where: { id: deviceId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (count) await audit({ action: "library.device_revoked", actorId: userId, targetType: "device", targetId: deviceId });
  return { revoked: count === 1 };
}

async function activeEntitlement(userId: string, productId: string) {
  const now = new Date();
  const list = await db.entitlement.findMany({
    where: { userId, productId, revokedAt: null, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
    include: { plan: { select: { name: true, kind: true, interval: true } } },
  });
  // Une licence permanente avant tout ; sinon celle qui dure le plus longtemps.
  return list.sort((a, b) => (a.endsAt === null ? -1 : b.endsAt === null ? 1 : b.endsAt.getTime() - a.endsAt.getTime()))[0] ?? null;
}

/** IA locales possédées (ou publiées par l'utilisateur), avec le manifeste signé de la version active. */
export async function getLibrary(userId: string) {
  const now = new Date();
  const graceStart = new Date(now.getTime() - RENEW_GRACE_DAYS * 86_400_000);
  const entitlements = await db.entitlement.findMany({
    where: { userId, revokedAt: null, OR: [{ endsAt: null }, { endsAt: { gt: graceStart } }], product: { delivery: "LOCAL" } },
    select: { productId: true, endsAt: true, planId: true, subscriptionId: true, plan: { select: { name: true, kind: true } } },
  });
  const own = await db.product.findMany({ where: { delivery: "LOCAL", creator: { userId } }, select: { id: true } });
  const ids = [...new Set([...entitlements.map((e) => e.productId), ...own.map((p) => p.id)])];
  const products = await db.product.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, slug: true, name: true, tagline: true, logoUrl: true, type: true, status: true,
      creator: { select: { displayName: true, handle: true, userId: true } },
      activeVersion: { select: { version: true, manualVerifiedAt: true, package: { select: { id: true, status: true, runtime: true, signedManifest: true, signature: true, metadata: true } } } },
    },
  });
  const grantsRevoked = await db.keyGrant.findMany({
    where: { device: { userId }, package: { status: "REVOKED" } },
    select: { packageId: true },
    distinct: ["packageId"],
  });
  return {
    items: products.map((p) => {
      const ents = entitlements.filter((e) => e.productId === p.id);
      const active = ents.filter((e) => e.endsAt === null || e.endsAt > now);
      // L'accès le plus durable d'abord ; à défaut, le dernier terminé (pour proposer le renouvellement).
      const best = [...(active.length ? active : ents)].sort((a, b) => (a.endsAt === null ? -1 : b.endsAt === null ? 1 : b.endsAt.getTime() - a.endsAt.getTime()))[0];
      const pkg = p.activeVersion?.package?.status === "APPROVED" ? p.activeVersion.package : null;
      return {
        product: { id: p.id, slug: p.slug, name: p.name, tagline: p.tagline, logoUrl: p.logoUrl, type: p.type, creator: p.creator.displayName, handle: p.creator.handle, verification: pkg ? (p.activeVersion!.manualVerifiedAt ? "manual" : "auto") : null },
        owner: p.creator.userId === userId,
        access: best
          ? {
              plan: best.plan.name,
              kind: best.plan.kind,
              endsAt: best.endsAt,
              expired: active.length === 0,
              renew: best.plan.kind === "SUBSCRIPTION" && best.subscriptionId ? { planId: best.planId, subscriptionId: best.subscriptionId } : null,
            }
          : null,
        package: pkg ? { id: pkg.id, version: p.activeVersion!.version, runtime: pkg.runtime, manifest: pkg.signedManifest, signature: pkg.signature, metadata: pkg.metadata } : null,
      };
    }),
    revokedPackageIds: grantsRevoked.map((g) => g.packageId),
    maxDevices: MAX_DEVICES,
  };
}

/** Clé de contenu chiffrée pour l'appareil + licence signée. */
export async function issueKey(userId: string, deviceId: string, packageId: string) {
  const { key: signingKey } = requireSigningKey();
  const limit = await rateLimit(`key:${deviceId}`, 60, 3_600_000);
  if (!limit.allowed) throw new PackageError("rate_limited", 429);
  const device = await db.device.findUnique({ where: { id: deviceId } });
  if (!device || device.userId !== userId) throw new PackageError("device_not_found", 404);
  if (device.revokedAt) throw new PackageError("device_revoked", 403);
  const pkg = await db.modelPackage.findUnique({ where: { id: packageId }, include: { product: { include: { creator: true } } } });
  if (!pkg) throw new PackageError("package_not_found", 404);
  if (pkg.status === "REVOKED") throw new PackageError("package_revoked", 410);
  if (pkg.status !== "APPROVED") throw new PackageError("package_not_approved", 409);

  const isOwner = pkg.product.creator.userId === userId;
  const entitlement = await activeEntitlement(userId, pkg.productId);
  if (!entitlement && !isOwner) throw new PackageError("no_access", 402);

  const now = new Date();
  const max = new Date(now.getTime() + LICENCE_MAX_DAYS * 86_400_000);
  const validUntil = entitlement?.endsAt && entitlement.endsAt < max ? entitlement.endsAt : max;
  const grant = await db.keyGrant.create({ data: { packageId, deviceId, entitlementId: entitlement?.id ?? null, validUntil } });
  await db.device.update({ where: { id: deviceId }, data: { lastSeenAt: now } });

  const contentKey = Buffer.from(decryptSecret(pkg.contentKeyEncrypted), "base64");
  const licence: Licence = { v: 1, licenceId: grant.id, userId, deviceId, packageId, productId: pkg.productId, validUntil: validUntil.toISOString(), issuedAt: now.toISOString() };
  const signed = signDocument("licence", licence, signingKey);
  await audit({ action: "library.key_issued", actorId: userId, targetType: "package", targetId: packageId, metadata: { deviceId, owner: isOwner } });
  return { sealedKey: sealForDevice(contentKey, device.publicKey, keyContext(packageId, deviceId)), licence: signed };
}

/** Accès à un fichier hébergé par la plateforme : acheteur avec un droit actif, ou créateur du produit. */
export async function fileForDownload(userId: string, fileId: string) {
  const file = await db.packageFile.findUnique({ where: { id: fileId }, include: { package: { include: { product: { include: { creator: true } } } } } });
  if (!file) throw new PackageError("file_not_found", 404);
  const isOwner = file.package.product.creator.userId === userId;
  if (!isOwner) {
    if (file.package.status !== "APPROVED") throw new PackageError("package_not_approved", 409);
    if (!(await activeEntitlement(userId, file.package.productId))) throw new PackageError("no_access", 402);
  }
  if (file.hosting === "EXTERNAL") return { redirect: file.url! };
  if (file.uploadedBytes !== file.encryptedSize) throw new PackageError("upload_incomplete", 409);
  return { path: storagePath(file.storageKey!), size: file.encryptedSize };
}
