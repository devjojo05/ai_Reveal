import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/server/db";
import { authenticateApiKey, createApiKey, revokeApiKey } from "@/server/developers/api-keys";
import { decideDeviceLogin, DeviceError, findPendingRequest, pollDeviceLogin, purgeDeviceRequests, startDeviceLogin } from "@/server/developers/device";
import { readUpload, saveUpload, UploadError } from "@/server/storage/uploads";
import { setPlanActive, StudioError } from "@/server/studio/studio";
import { sendRenewalReminders } from "@/server/billing/subscriptions";
import { recordWorkerHeartbeat, workerStatus } from "@/server/worker-status";
import { makeCreator, makePlan, makeProduct, makeUser } from "./factory";
import * as studioProducts from "@/app/api/v1/studio/products/route";
import * as meRoute from "@/app/api/v1/me/route";
import * as adminSettings from "@/app/api/v1/admin/settings/route";
import * as cliApprove from "@/app/api/v1/cli/device/approve/route";

const ROUTES = { "studio/products": studioProducts, me: meRoute, "admin/settings": adminSettings, "cli/device/approve": cliApprove };

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

const deviceError = (code: string) => (e: unknown) => e instanceof DeviceError && e.code === code;

describe("connexion de la CLI (device flow)", () => {
  it("attente, approbation par l'utilisateur, clé remise une seule fois avec les périmètres run + studio", async () => {
    const user = await makeUser();
    const start = await startDeviceLogin("ip-1", "portable-ada (win32)");
    expect(start.userCode).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(start.verificationUriComplete).toContain(`/cli/authorize?code=${start.userCode}`);
    expect(await pollDeviceLogin(start.deviceCode)).toEqual({ status: "pending", interval: 3 });

    // Le code se saisit sans tiret ni majuscules.
    expect((await findPendingRequest(start.userCode.replace("-", "").toLowerCase()))?.clientName).toBe("portable-ada (win32)");

    await decideDeviceLogin(user.id, start.userCode, true);
    const r = await pollDeviceLogin(start.deviceCode);
    expect(r.status).toBe("approved");
    const apiKey = (r as { apiKey: string }).apiKey;
    expect(apiKey).toMatch(/^aim_/);

    // Remise unique : la clé chiffrée est effacée du serveur.
    expect(await pollDeviceLogin(start.deviceCode)).toEqual({ status: "expired" });
    const stored = await db.cliDeviceRequest.findFirstOrThrow({ where: { userCode: start.userCode } });
    expect(stored.status).toBe("CONSUMED");
    expect(stored.keyEncrypted).toBeNull();

    const auth = await authenticateApiKey(`Bearer ${apiKey}`);
    expect(auth?.userId).toBe(user.id);
    expect(auth?.scopes.sort()).toEqual(["library", "run", "studio"]);
    expect((await db.apiKey.findUniqueOrThrow({ where: { id: auth!.apiKeyId } })).name).toContain("CLI · portable-ada");
    expect(await db.auditLog.count({ where: { action: "developer.cli_authorized", actorId: user.id } })).toBe(1);
  });

  it("refus : aucune clé créée ; une demande ne se décide qu'une fois", async () => {
    const user = await makeUser();
    const start = await startDeviceLogin("ip-2", "x");
    await decideDeviceLogin(user.id, start.userCode, false);
    expect(await pollDeviceLogin(start.deviceCode)).toEqual({ status: "denied" });
    expect(await db.apiKey.count({ where: { userId: user.id } })).toBe(0);
    await expect(decideDeviceLogin(user.id, start.userCode, true)).rejects.toSatisfy(deviceError("device_code_invalid"));
  });

  it("demande expirée ou code inconnu : refusés ; purge des anciennes demandes", async () => {
    const user = await makeUser();
    const start = await startDeviceLogin("ip-3", "x");
    await db.cliDeviceRequest.updateMany({ where: { userCode: start.userCode }, data: { expiresAt: new Date(Date.now() - 1000), createdAt: new Date(Date.now() - 2 * 86_400_000) } });
    expect(await pollDeviceLogin(start.deviceCode)).toEqual({ status: "expired" });
    expect(await findPendingRequest(start.userCode)).toBeNull();
    await expect(decideDeviceLogin(user.id, start.userCode, true)).rejects.toSatisfy(deviceError("device_code_invalid"));
    await expect(pollDeviceLogin("x".repeat(40))).rejects.toSatisfy(deviceError("device_code_invalid"));
    await db.cliDeviceRequest.updateMany({ where: { userCode: start.userCode }, data: { expiresAt: new Date(Date.now() - 2 * 86_400_000) } });
    expect(await purgeDeviceRequests()).toBe(1);
  });

  it("limite les démarrages de connexion par adresse", async () => {
    for (let i = 0; i < 10; i++) await startDeviceLogin("ip-burst", "x");
    await expect(startDeviceLogin("ip-burst", "x")).rejects.toSatisfy(deviceError("rate_limited"));
  });
});

describe("périmètres des clés API", () => {
  const call = async (mod: keyof typeof ROUTES, method: "GET" | "POST", key: string | null, params: Record<string, string> = {}) => {
    const handlers = ROUTES[mod] as unknown as Record<string, (req: NextRequest, ctx: unknown) => Promise<Response>>;
    const req = new NextRequest(`http://localhost:3000/api/v1/${mod}`, {
      method,
      headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json" },
      body: method === "POST" ? "{}" : undefined,
    });
    const res = await handlers[method]!(req, { params: Promise.resolve(params) });
    return { status: res.status, body: (await res.json()) as { data?: unknown; error?: { code: string } } };
  };

  it("run seul : pas d'accès au studio ; studio : accès ; jamais l'administration", async () => {
    const { user } = await makeCreator();
    const run = (await createApiKey(user.id, { name: "app" })).key;
    const studio = (await createApiKey(user.id, { name: "cli", scopes: ["run", "studio"] })).key;

    expect((await call("studio/products", "GET", run)).body.error?.code).toBe("scope_missing");
    const ok = await call("studio/products", "GET", studio);
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual([]);
    expect((await call("me", "GET", run)).status).toBe(200);
    expect((await call("admin/settings", "GET", studio)).body.error?.code).toBe("api_key_not_allowed");
    expect((await call("cli/device/approve", "POST", studio)).body.error?.code).toBe("api_key_not_allowed");

    await revokeApiKey(user.id, (await authenticateApiKey(`Bearer ${studio}`))!.apiKeyId);
    expect((await call("studio/products", "GET", studio)).status).toBe(401);
  });

  it("refuse un périmètre inconnu à la création", async () => {
    const user = await makeUser();
    await expect(createApiKey(user.id, { name: "x", scopes: ["admin"] })).rejects.toThrow();
    await expect(createApiKey(user.id, { name: "x", scopes: [] })).rejects.toThrow();
  });
});

describe("téléversement d'images", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "aim-up-"));
    process.env.UPLOAD_DIR = dir;
  });
  afterAll(async () => {
    delete process.env.UPLOAD_DIR;
    await rm(dir, { recursive: true, force: true });
  });

  it("identifie le format par son contenu, déduplique, sert le fichier", async () => {
    const user = await makeUser();
    const a = await saveUpload(user.id, PNG);
    expect(a).toMatchObject({ contentType: "image/png", reused: false, size: PNG.length });
    expect(a.url).toMatch(/^\/api\/v1\/files\/[A-Za-z0-9_-]+\.png$/);
    expect((await saveUpload(user.id, PNG)).key).toBe(a.key);
    expect(await readdir(dir)).toHaveLength(1);
    expect((await readUpload(a.key))?.bytes.equals(Buffer.from(PNG))).toBe(true);
    expect(await readUpload("../../.env")).toBeNull();

    const { GET } = await import("@/app/api/v1/files/[key]/route");
    const res = await GET(new Request(`http://localhost${a.url}`), { params: Promise.resolve({ key: a.key }) });
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
  });

  it("refuse SVG, HTML, fichiers vides ou trop lourds", async () => {
    const user = await makeUser();
    const reject = (bytes: Uint8Array, code: string) => expect(saveUpload(user.id, bytes)).rejects.toSatisfy((e) => e instanceof UploadError && e.code === code);
    await reject(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), "file_type_not_allowed");
    await reject(new TextEncoder().encode("<!doctype html><script>x</script>"), "file_type_not_allowed");
    await reject(new Uint8Array(0), "file_empty");
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set(PNG);
    await reject(big, "file_too_large");
  });
});

describe("offres retirées du manifeste", () => {
  it("se désactivent sans changer leurs conditions, même déjà vendues", async () => {
    const { user, creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { priceAmount: 9_900_000n });
    const off = await setPlanActive(user.id, product.id, plan.id, false);
    expect(off.active).toBe(false);
    expect(off.priceAmount).toBe(9_900_000n);
    const other = await makeCreator();
    await expect(setPlanActive(other.user.id, product.id, plan.id, true)).rejects.toSatisfy((e) => e instanceof StudioError && e.code === "product_not_found");
  });
});

describe("rappels de renouvellement", () => {
  it("un seul e-mail par période, uniquement aux comptes avec e-mail vérifié", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { kind: "SUBSCRIPTION", interval: "MONTH" });
    const soon = new Date(Date.now() + 2 * 86_400_000);
    const sub = async (userId: string, over: Record<string, unknown> = {}) =>
      db.subscription.create({ data: { userId, productId: product.id, planId: plan.id, status: "ACTIVE", provider: "SOLANA", currentPeriodStart: new Date(), currentPeriodEnd: soon, ...over } });

    const withEmail = await makeUser();
    const unverified = await makeUser({ verified: false });
    const s1 = await sub(withEmail.id);
    await sub(unverified.id);
    await sub((await makeUser()).id, { cancelAtPeriodEnd: true });
    await sub((await makeUser()).id, { currentPeriodEnd: new Date(Date.now() + 10 * 86_400_000) });

    expect(await sendRenewalReminders()).toBe(1);
    expect(await sendRenewalReminders()).toBe(0);
    const mails = await db.emailMessage.findMany({ where: { to: withEmail.email! } });
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toContain(product.name);
    expect(mails[0]!.status).toBe("NOT_CONFIGURED");

    // Période renouvelée : un nouveau rappel pour la nouvelle échéance.
    await db.subscription.update({ where: { id: s1.id }, data: { currentPeriodEnd: new Date(soon.getTime() + 12 * 3600_000) } });
    expect(await sendRenewalReminders()).toBe(1);
  });
});

describe("signal de vie du worker", () => {
  it("jamais lancé, actif, puis arrêté", async () => {
    expect((await workerStatus()).state).toBe("never");
    await recordWorkerHeartbeat({ durationMs: 12, failures: ["webhooks livrés"] });
    const s = await workerStatus();
    expect(s.state).toBe("ok");
    expect(s.failures).toEqual(["webhooks livrés"]);
    expect((await workerStatus(Date.now() + 4 * 60_000)).state).toBe("stale");
  });
});
