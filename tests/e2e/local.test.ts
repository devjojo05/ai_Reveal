/**
 * IA locale de bout en bout, sur le vrai serveur et avec le vrai binaire de la CLI :
 *   le développeur publie un modèle GGUF (chiffré sur son poste, envoyé en plusieurs morceaux)
 *   → vérification automatique (modèle réellement chargé et testé par llama.cpp) → signature et
 *     publication sans intervention humaine (badge orange) → vérification manuelle facultative (vert)
 *   → un acheteur obtient l'offre, enregistre son appareil, reçoit la clé chiffrée pour lui seul,
 *     télécharge le fichier et le déchiffre : exactement ce que fera l'app de bureau.
 *
 *   npm run build && ALLOW_PRIVATE_URLS=true npm start   puis   npm run test:e2e
 */
import "dotenv/config";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { BASE, Client } from "./helpers";
import { buildTinyModel } from "../fixtures/tiny-model.mjs";
import { decryptFile } from "../../src/lib/packages/format";
import { generateDeviceKeyPair, keyContext, openOnDevice } from "../../src/lib/packages/sealed";
import { verifyDocument, type PackageManifest } from "../../src/lib/packages/signing";

const CLI = path.resolve(import.meta.dirname, "../../cli/dist/aimarket.mjs");
const db = new PrismaClient();
const stamp = Date.now().toString(36);
const dev = new Client(`198.51.100.${(Date.now() + 31) % 250}`);
const buyer = new Client(`198.51.100.${(Date.now() + 57) % 250}`);
let project = "";
let home = "";
let devKey = "";
let buyerKey = "";
let model: Buffer;
const ctx: { productId?: string; slug?: string; packageId?: string } = {};

/** Clé API par la connexion « appareil » (approuvée avec la session wallet), comme l'app et la CLI. */
async function deviceKey(c: Client) {
  const start = await c.call("/api/v1/cli/device", { body: { clientName: "test e2e" }, auth: false });
  const approve = await c.call("/api/v1/cli/device/approve", { body: { userCode: start.json.data.userCode, approve: true } });
  expect(approve.status).toBe(200);
  const token = await c.call("/api/v1/cli/token", { body: { deviceCode: start.json.data.deviceCode }, auth: false });
  expect(token.json.data.status).toBe("approved");
  return token.json.data.apiKey as string;
}

function cli(args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = { ...process.env, AIMARKET_HOME: home, AIMARKET_URL: BASE, AIMARKET_API_KEY: devKey, NO_COLOR: "1" };
    const child = spawn(process.execPath, [CLI, ...args], { cwd: project, env });
    let out = "";
    let err = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("close", (code) => resolve({ code: code ?? 1, out, err }));
  });
}

const api = async (c: Client, key: string, p: string, body?: unknown) => {
  const r = await c.call(p, { bearer: key, body });
  return r;
};

beforeAll(async () => {
  project = await mkdtemp(path.join(os.tmpdir(), "aim-local-"));
  home = await mkdtemp(path.join(os.tmpdir(), "aim-lhome-"));
  // Vrai petit modèle (chargé et exécuté par le serveur), complété à 18 Mo pour un envoi en deux morceaux.
  model = Buffer.concat([buildTinyModel({ name: "Mini e2e" }), randomBytes(18 * 1024 * 1024)]);
  await writeFile(path.join(project, "model.gguf"), model);
  await writeFile(path.join(project, "README.md"), "Un petit modèle de test exécuté entièrement sur le PC de l'acheteur.");
  await writeFile(path.join(project, "prompt.md"), "Tu es un assistant local.");
  await writeFile(path.join(project, "aimarket.json"), JSON.stringify({
    name: `Local ${stamp}`,
    tagline: "Tourne sur votre PC",
    description: "file:README.md",
    type: "LLM",
    store: { handle: `loc-${stamp}`.slice(0, 30), name: "Boutique locale" },
    local: {
      runtime: "llama.cpp",
      model: "./model.gguf",
      card: { license: "mit", languages: ["fr"], limitations: "Modèle de test : réponses sans aucun sens." },
      config: { contextSize: 512, systemPrompt: "file:prompt.md", minVramGb: 2, temperature: 0.5, topP: 0.9, userAdjustable: ["temperature"], starters: ["Bonjour !"] },
    },
    version: "1.0.0",
    plans: [{ name: "Essai", kind: "FREE" }, { name: "Licence", kind: "ONE_TIME", currency: "USDC", price: "4.90" }],
  }));
});

afterAll(async () => {
  try {
    const links = await db.walletLink.findMany({ where: { address: { in: [dev.wallet.address, buyer.wallet.address] } } });
    const ids = links.map((l) => l.userId);
    const creators = await db.creatorProfile.findMany({ where: { userId: { in: ids } }, select: { id: true } });
    await db.order.deleteMany({ where: { buyerId: { in: ids } } });
    await db.product.deleteMany({ where: { creatorId: { in: creators.map((c) => c.id) } } });
    await db.cliDeviceRequest.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  } finally {
    await db.$disconnect();
    await rm(project, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  }
});

describe("IA locale de bout en bout", () => {
  it("le développeur publie son modèle avec la CLI : chiffré, envoyé par morceaux, vérifié et signé automatiquement", async () => {
    await dev.login();
    devKey = await deviceKey(dev);
    const v = await cli(["validate"]);
    expect(v.code).toBe(0);
    expect(v.out).toContain("sur le PC de l'acheteur");
    const r = await cli(["deploy", "--submit"]);
    expect(r.err).not.toContain("échoué");
    expect(r.code).toBe(0);
    expect(r.out).toContain("version 1.0.0 déclarée");
    expect(r.out).toContain("validée par la vérification automatique et signée");
    expect(r.out).toContain("format:model.gguf");
    expect(r.out).toContain("model:generate");
    const state = JSON.parse(await readFile(path.join(project, ".aimarket", "state.json"), "utf8"));
    ctx.productId = state.productId;
    const pkg = await db.modelPackage.findFirstOrThrow({ where: { productId: ctx.productId }, include: { files: true } });
    ctx.packageId = pkg.id;
    expect(pkg.status).toBe("APPROVED");
    expect(pkg.reviewedById).toBeNull();
    expect(pkg.files[0]!.uploadedBytes).toBe(pkg.files[0]!.encryptedSize);
    // Le serveur ne reçoit jamais le modèle en clair.
    const { storagePath } = await import("../../src/server/packages/common");
    const stored = await readFile(storagePath(pkg.files[0]!.storageKey!));
    expect(stored.subarray(0, 8).toString()).toBe("AIMENC01");
    expect(stored.includes(model.subarray(0, 64))).toBe(false);
  }, 120_000);

  it("redéploiement sans changement : rien n'est rechiffré ni renvoyé", async () => {
    const r = await cli(["deploy"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("déjà chiffré");
    expect(r.out).toContain("version 1.0.0 inchangée");
  }, 60_000);

  it("la fiche est publiée sans intervention humaine (badge orange) ; l'équipe peut la vérifier (badge vert)", async () => {
    let product = await db.product.findUniqueOrThrow({ where: { id: ctx.productId } });
    for (let i = 0; i < 100 && product.status !== "PUBLISHED"; i++) {
      await new Promise((r) => setTimeout(r, 200));
      product = await db.product.findUniqueOrThrow({ where: { id: ctx.productId } });
    }
    expect(product.status).toBe("PUBLISHED");
    ctx.slug = product.slug;
    expect((await dev.call(`/api/v1/products/${ctx.slug}`)).json.data.verification).toBe("auto");
    const s = await cli(["status"]);
    expect(s.out).toContain("validé et signé");
    expect(s.out).toContain("illimité (local)");
    const versions = await cli(["versions"]);
    expect(versions.code).toBe(0);
    expect(versions.out).toContain("orange (auto)");
    expect(versions.out).toContain("automatique");

    // Vérification manuelle : réservée à l'administration, avec une session (jamais par clé API).
    expect((await api(dev, devKey, `/api/v1/admin/versions/${product.activeVersionId}`, { verified: true })).status).toBe(403);
    const userId = (await db.walletLink.findUniqueOrThrow({ where: { address: dev.wallet.address } })).userId;
    await db.userRole.create({ data: { userId, role: "ADMIN" } });
    const verify = await dev.call(`/api/v1/admin/versions/${product.activeVersionId}`, { body: { verified: true } });
    expect(verify.status).toBe(200);
    expect((await dev.call(`/api/v1/products/${ctx.slug}`)).json.data.verification).toBe("manual");
    expect((await cli(["versions"])).out).toContain("vert (équipe)");
  }, 60_000);

  it("l'acheteur obtient l'IA, reçoit une clé pour son seul appareil, télécharge et déchiffre le modèle", async () => {
    await buyer.login();
    buyerKey = await deviceKey(buyer);
    const page = await buyer.call(`/api/v1/products/${ctx.slug}`);
    expect(page.json.data.delivery).toBe("LOCAL");
    expect(page.json.data.localPackage.metadata.model.architecture).toBe("llama");
    expect(page.json.data.localPackage.requirements.minVramGb).toBe(2);
    expect(page.json.data.localPackage.card).toMatchObject({ license: "mit", languages: ["fr"] });
    expect(page.json.data.localPackage.starters).toEqual(["Bonjour !"]);
    expect(page.json.data.localPackage.variants[0].minRamGb).toBeGreaterThan(0);
    expect(JSON.stringify(page.json.data)).not.toContain("Tu es un assistant local");
    const free = page.json.data.plans.find((p: { kind: string }) => p.kind === "FREE");
    const order = await api(buyer, buyerKey, "/api/v1/orders", { planId: free.id, provider: "FREE" });
    expect(order.json.data.order.status).toBe("PAID");

    const lib = await api(buyer, buyerKey, "/api/v1/library");
    const item = lib.json.data.items.find((i: { product: { id: string } }) => i.product.id === ctx.productId);
    expect(item.package.version).toBe("1.0.0");
    expect(verifyDocument("package", item.package.manifest, item.package.signature, process.env.PACKAGE_SIGNING_PUBLIC_KEY!)).toBe(true);
    const manifest = JSON.parse(item.package.manifest) as PackageManifest;
    const file = manifest.files[0]!;

    const device = generateDeviceKeyPair();
    const reg = await api(buyer, buyerKey, "/api/v1/devices", { name: "PC e2e", publicKey: device.publicKey });
    expect(reg.status).toBe(200);
    const grant = await api(buyer, buyerKey, `/api/v1/library/packages/${item.package.id}/key`, { deviceId: reg.json.data.id });
    expect(grant.status).toBe(200);
    expect(verifyDocument("licence", grant.json.data.licence.payload, grant.json.data.licence.signature, process.env.PACKAGE_SIGNING_PUBLIC_KEY!)).toBe(true);
    const contentKey = openOnDevice(grant.json.data.sealedKey, device.privateKey, keyContext(item.package.id, reg.json.data.id));

    const dl = await fetch(`${BASE}/api/v1/library/files/${file.id}`, { headers: { authorization: `Bearer ${buyerKey}` } });
    expect(dl.status).toBe(200);
    const encrypted = Buffer.from(await dl.arrayBuffer());
    expect(createHash("sha256").update(encrypted).digest("hex")).toBe(file.sha256Encrypted);
    await writeFile(path.join(home, "dl.aimenc"), encrypted);
    await decryptFile(path.join(home, "dl.aimenc"), path.join(home, "model.gguf"), contentKey, { expectedSha256Plain: file.sha256Plain });
    expect((await readFile(path.join(home, "model.gguf"))).equals(model)).toBe(true);

    // Reprise d'un téléchargement interrompu.
    const part = await fetch(`${BASE}/api/v1/library/files/${file.id}`, { headers: { authorization: `Bearer ${buyerKey}`, range: "bytes=1000-1999" } });
    expect(part.status).toBe(206);
    expect(Buffer.from(await part.arrayBuffer()).equals(encrypted.subarray(1000, 2000))).toBe(true);
  }, 120_000);

  it("une clé API ne peut ni payer ni valider ; un inconnu n'obtient rien", async () => {
    const intruder = new Client();
    await intruder.login();
    const key = await deviceKey(intruder);
    const pkgId = ctx.packageId!;
    expect((await api(intruder, key, `/api/v1/admin/packages/${pkgId}`, { action: "approve" })).json.error.code).toBe("api_key_not_allowed");
    const reg = await api(intruder, key, "/api/v1/devices", { name: "x", publicKey: generateDeviceKeyPair().publicKey });
    expect((await api(intruder, key, `/api/v1/library/packages/${pkgId}/key`, { deviceId: reg.json.data.id })).json.error.code).toBe("no_access");
    const file = await db.packageFile.findFirstOrThrow({ where: { packageId: pkgId } });
    expect((await fetch(`${BASE}/api/v1/library/files/${file.id}`, { headers: { authorization: `Bearer ${key}` } })).status).toBe(402);
    const links = await db.walletLink.findUniqueOrThrow({ where: { address: intruder.wallet.address } });
    await db.cliDeviceRequest.deleteMany({ where: { userId: links.userId } });
    await db.user.delete({ where: { id: links.userId } });
  }, 60_000);
});
