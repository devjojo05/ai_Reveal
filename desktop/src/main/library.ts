import { rm } from "node:fs/promises";
import path from "node:path";
import { verifyDocument, type Licence, type PackageManifest } from "../../../src/lib/packages/signing";
import { keyContext, openOnDevice } from "../../../src/lib/packages/sealed";
import { api } from "./session";
import * as store from "./store";
import type { LibraryItem } from "../shared/ipc";
import { downloadState } from "./downloads";
import { gpuInfo, ramGb } from "./engine-llama";
import { filesFor, recommendVariant, variantChoices, variantsOf } from "./variants";

declare const __SIGNING_PUBLIC_KEYS__: string[];

export const signingConfigured = () => __SIGNING_PUBLIC_KEYS__.length > 0;

export function verifiedManifest(payload: string, signature: string): PackageManifest {
  if (!verifyDocument("package", payload, signature, __SIGNING_PUBLIC_KEYS__)) throw new Error("manifest_signature_invalid");
  return JSON.parse(payload) as PackageManifest;
}

interface ServerLibrary {
  items: {
    product: { id: string; slug: string; name: string; tagline: string; logoUrl: string | null; creator: string; verification?: "auto" | "manual" | null };
    owner: boolean;
    access: { plan: string; kind: string; endsAt: string | null; expired?: boolean; renew?: { planId: string; subscriptionId: string } | null } | null;
    package: { id: string; version: string; runtime: "LLAMA_CPP" | "WEB"; manifest: string; signature: string; metadata: Record<string, unknown> } | null;
  }[];
  revokedPackageIds: string[];
}

export const packageDir = (packageId: string) => path.join(store.modelsDir(), packageId);

async function deleteLocal(packageId: string) {
  await rm(packageDir(packageId), { recursive: true, force: true });
  store.removePackage(packageId);
}

export async function chosenVariant(manifest: PackageManifest, packageId: string): Promise<{ selected: string | null; recommended: string | null }> {
  const variants = variantsOf(manifest);
  if (!variants.length) return { selected: null, recommended: null };
  const gpu = await gpuInfo();
  const recommended = recommendVariant(variants, { vramGb: gpu.vramGb, ramGb: ramGb() });
  const stored = store.packages()[packageId]?.variant;
  return { selected: stored && variants.some((v) => v.fileId === stored) ? stored : recommended, recommended };
}

export async function wantedFiles(manifest: PackageManifest, packageId: string) {
  return filesFor(manifest, (await chosenVariant(manifest, packageId)).selected);
}

export async function syncLibrary(): Promise<LibraryItem[]> {
  const lib = await api().get<ServerLibrary>("/api/v1/library");
  for (const id of lib.revokedPackageIds) if (store.packages()[id]) await deleteLocal(id);

  const items: LibraryItem[] = [];
  for (const it of lib.items) {
    let manifest: PackageManifest | null = null;
    if (it.package) {
      try {
        manifest = verifiedManifest(it.package.manifest, it.package.signature);
      } catch {
        manifest = null;
      }
    }
    for (const [id, p] of Object.entries(store.packages())) {
      if (p.productId === it.product.id && id !== it.package?.id) await deleteLocal(id);
    }
    if (manifest && it.package && !store.packages()[it.package.id]) {
      store.putPackage(it.package.id, {
        productId: it.product.id, productName: it.product.name, version: it.package.version, runtime: it.package.runtime,
        manifest: it.package.manifest, signature: it.package.signature, files: {}, installed: false,
      });
    }
    const local = it.package ? store.packages()[it.package.id] : undefined;
    const choice = manifest ? await chosenVariant(manifest, it.package!.id) : { selected: null, recommended: null };
    const wanted = manifest ? filesFor(manifest, choice.selected) : new Set<string>();
    const size = manifest ? manifest.files.filter((f) => wanted.has(f.id)).reduce((n, f) => n + Number(f.encryptedSize), 0) : 0;
    const licence = local?.licence ? (JSON.parse(local.licence.payload) as Licence) : null;
    const complete = Boolean(local && [...wanted].every((id) => local.files[id]?.done));
    const install = it.package ? downloadState(it.package.id) : { state: "none" as const, done: 0, total: 0 };
    items.push({
      productId: it.product.id, slug: it.product.slug, name: it.product.name, tagline: it.product.tagline, creator: it.product.creator, logoUrl: it.product.logoUrl,
      owner: it.owner, access: it.access, verification: it.product.verification ?? null,
      packageId: manifest ? it.package!.id : null, version: it.package?.version ?? null, runtime: it.package?.runtime ?? null,
      sizeBytes: size, model: (it.package?.metadata?.model as Record<string, unknown>) ?? null,
      variants: manifest ? variantChoices(manifest, choice.selected, choice.recommended, local?.files ?? {}) : [],
      card: manifest ? ((manifest.config.card as LibraryItem["card"]) ?? null) : null,
      install: install.state === "installed" && !complete ? { state: "none", done: 0, total: 0 } : install,
      licenceValidUntil: licence?.validUntil ?? null,
    });
  }
  const kept = new Set(lib.items.map((i) => i.product.id));
  for (const [id, p] of Object.entries(store.packages())) if (!kept.has(p.productId)) await deleteLocal(id);
  return items;
}

export function offlineLibrary(): LibraryItem[] {
  const out: LibraryItem[] = [];
  for (const [id, p] of Object.entries(store.packages())) {
    if (!p.installed) continue;
    let manifest: PackageManifest;
    try {
      manifest = verifiedManifest(p.manifest, p.signature);
    } catch {
      continue;
    }
    const licence = p.licence ? (JSON.parse(p.licence.payload) as Licence) : null;
    out.push({
      productId: p.productId, slug: manifest.productSlug, name: p.productName, tagline: "", creator: "", logoUrl: null,
      owner: false, access: null, verification: null,
      packageId: id, version: p.version, runtime: p.runtime,
      sizeBytes: manifest.files.filter((f) => p.files[f.id]?.done).reduce((n, f) => n + Number(f.encryptedSize), 0),
      model: null, variants: [], card: (manifest.config.card as LibraryItem["card"]) ?? null,
      install: { state: "installed", done: 1, total: 1 },
      licenceValidUntil: licence?.validUntil ?? null,
      offline: true,
    });
  }
  return out;
}

export async function contentKeyFor(packageId: string): Promise<{ key: Buffer; licence: Licence }> {
  const p = store.packages()[packageId];
  const device = store.getDevice();
  if (!p || !device?.id) throw new Error("not_installed");
  const check = (payload: string, signature: string) => {
    if (!verifyDocument("licence", payload, signature, __SIGNING_PUBLIC_KEYS__)) throw new Error("licence_signature_invalid");
    const l = JSON.parse(payload) as Licence;
    if (l.packageId !== packageId || l.deviceId !== device.id) throw new Error("licence_mismatch");
    return l;
  };
  let online = false;
  try {
    const r = await api().post<{ sealedKey: string; licence: { payload: string; signature: string } }>(`/api/v1/library/packages/${packageId}/key`, { deviceId: device.id });
    check(r.licence.payload, r.licence.signature);
    store.putPackage(packageId, { ...p, sealedKey: r.sealedKey, licence: r.licence });
    online = true;
  } catch (e) {
    const offline = e instanceof Error && "code" in e && (e as { code: string }).code === "network";
    if (!offline || !p.sealedKey || !p.licence) throw e;
  }
  const stored = store.packages()[packageId]!;
  const licence = check(stored.licence!.payload, stored.licence!.signature);
  if (!online && store.clockRolledBack()) throw new Error("clock_rollback");
  store.observeTime(Date.now());
  if (new Date(licence.validUntil).getTime() < Date.now()) throw new Error("licence_expired");
  return { key: openOnDevice(stored.sealedKey!, device.privateKey, keyContext(packageId, device.id)), licence };
}

export async function removeInstall(packageId: string) {
  const p = store.packages()[packageId];
  await rm(packageDir(packageId), { recursive: true, force: true });
  if (p) store.putPackage(packageId, { ...p, files: {}, installed: false });
}
