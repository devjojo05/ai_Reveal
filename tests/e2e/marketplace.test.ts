/**
 * Parcours créateur → publication → client → exécution, de bout en bout sur
 * le serveur HTTP (npm run build && ALLOW_PRIVATE_URLS=true npm start).
 * Le « modèle » est un faux serveur compatible OpenAI lancé par ce test sur
 * 127.0.0.1 : il permet de vérifier toute la chaîne sans fournisseur payant.
 */
import "dotenv/config";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { BASE, Client } from "./helpers";

const db = new PrismaClient();
const stamp = Date.now().toString(36);
const ip = `198.51.100.${Date.now() % 250}`;
let model: Server;
let modelUrl = "";

const creator = new Client(ip);
const buyer = new Client(ip);
const admin = new Client(ip);
const userIdOf = async (c: Client) => (await db.walletLink.findUniqueOrThrow({ where: { address: c.wallet.address } })).userId;
const ctx: { productId?: string; slug?: string; freePlanId?: string; paidPlanId?: string; apiKey?: string } = {};

beforeAll(async () => {
  model = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      const { messages } = JSON.parse(body || "{}");
      res.end(JSON.stringify({ choices: [{ message: { content: `réponse à « ${messages?.at(-1)?.content} »` } }], usage: { prompt_tokens: 12, completion_tokens: 7 } }));
    });
  });
  await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
  modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
});

afterAll(async () => {
  const links = await db.walletLink.findMany({ where: { address: { in: [creator, buyer, admin].map((c) => c.wallet.address) } } });
  const ids = links.map((l) => l.userId);
  const creators = await db.creatorProfile.findMany({ where: { userId: { in: ids } }, select: { id: true } });
  await db.usageEvent.deleteMany({ where: { userId: { in: ids } } });
  await db.invoice.deleteMany({ where: { userId: { in: ids } } });
  await db.order.deleteMany({ where: { buyerId: { in: ids } } });
  await db.product.deleteMany({ where: { creatorId: { in: creators.map((c) => c.id) } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
  await new Promise<void>((r) => model.close(() => r()));
});

describe("parcours créateur", () => {
  it("ouvre sa boutique, branche son IA et soumet un produit", async () => {
    await creator.login();
    const handle = `e2e-${stamp}`.slice(0, 30);
    const c = await creator.call("/api/v1/studio/creator", { body: { handle, displayName: "Boutique E2E" } });
    expect(c.status).toBe(200);

    const conn = await creator.call("/api/v1/studio/connectors", { body: { name: "Mon modèle", kind: "OPENAI_COMPATIBLE", baseUrl: modelUrl, model: "m", secret: "sk-secret-e2e-9999" } });
    expect(conn.status).toBe(200);
    expect(JSON.stringify(conn.json)).not.toContain("sk-secret-e2e");

    const p = await creator.call("/api/v1/studio/products", {
      body: { name: `Assistant E2E ${stamp}`, tagline: "Une IA testée de bout en bout", description: "Description complète du produit de test de bout en bout.", type: "ASSISTANT", features: ["Rapide"], tags: ["e2e"], demoEnabled: true, apiEnabled: true },
    });
    expect(p.status).toBe(200);
    ctx.productId = p.json.data.id;
    ctx.slug = p.json.data.slug;

    const notReady = await creator.call(`/api/v1/studio/products/${ctx.productId}/submit`, { body: {} });
    expect(notReady.status).toBe(422);
    expect(notReady.json.error.details).toHaveProperty("version");

    expect((await creator.call(`/api/v1/studio/products/${ctx.productId}/versions`, { body: { version: "1.0", connectorId: conn.json.data.id, config: { systemPrompt: "Réponds brièvement." } } })).status).toBe(200);
    const unlimited = await creator.call(`/api/v1/studio/products/${ctx.productId}/plans`, { body: { name: "Illimité", kind: "SUBSCRIPTION", currency: "USDC", price: "9.99", interval: "MONTH" } });
    expect(unlimited.status).toBe(422);
    const free = await creator.call(`/api/v1/studio/products/${ctx.productId}/plans`, { body: { name: "Gratuit", kind: "FREE", currency: "USDC", price: "0", requestQuota: 3 } });
    expect(free.status).toBe(200);
    ctx.freePlanId = free.json.data.id;
    // Paiements uniquement en crypto : une offre en euros est refusée.
    const fiat = await creator.call(`/api/v1/studio/products/${ctx.productId}/plans`, { body: { name: "Pro", kind: "SUBSCRIPTION", currency: "EUR", price: "9.99", interval: "MONTH", requestQuota: 500 } });
    expect(fiat.status).toBe(422);
    expect(fiat.json.error.details.currency).toBe("currency_crypto_only");
    const paid = await creator.call(`/api/v1/studio/products/${ctx.productId}/plans`, { body: { name: "Pro", kind: "SUBSCRIPTION", currency: "USDC", price: "9.99", interval: "MONTH", requestQuota: 500 } });
    expect(paid.json.data.priceAmount).toBe("9990000");
    ctx.paidPlanId = paid.json.data.id;

    const test = await creator.call(`/api/v1/studio/products/${ctx.productId}/test`, { body: { messages: [{ role: "user", content: "essai créateur" }] } });
    expect(test.json.data.output.text).toBe("réponse à « essai créateur »");

    const sub = await creator.call(`/api/v1/studio/products/${ctx.productId}/submit`, { body: {} });
    expect(sub.json.data.status).toBe("PENDING_REVIEW");
  });

  it("vérification automatique : vrai appel du connecteur, contenu relu, puis publication (badge orange)", async () => {
    let status = "PENDING_REVIEW";
    for (let i = 0; i < 100 && status === "PENDING_REVIEW"; i++) {
      await new Promise((r) => setTimeout(r, 200));
      status = (await db.product.findUniqueOrThrow({ where: { id: ctx.productId } })).status;
    }
    expect(status).toBe("PUBLISHED");
    const p = await db.product.findUniqueOrThrow({ where: { id: ctx.productId } });
    expect((p.reviewChecks as { name: string; status: string }[]).find((c) => c.name === "connector:test")?.status).toBe("ok");
    expect((await buyer.call(`/api/v1/products/${ctx.slug}`)).json.data.verification).toBe("auto");

    // L'équipe peut ensuite vérifier manuellement (badge vert) ; un créateur ne le peut pas.
    await admin.login();
    await db.userRole.create({ data: { userId: await userIdOf(admin), role: "SUPER_ADMIN" } });
    expect((await creator.call(`/api/v1/admin/versions/${p.activeVersionId}`, { body: { verified: true } })).status).toBe(403);
    expect((await admin.call(`/api/v1/admin/versions/${p.activeVersionId}`, { body: { verified: true } })).status).toBe(200);
    expect((await buyer.call(`/api/v1/products/${ctx.slug}`)).json.data.verification).toBe("manual");
  });
});

describe("parcours client", () => {
  it("trouve l'IA dans la marketplace et sur sa fiche", async () => {
    await buyer.login();
    const search = await buyer.call(`/api/v1/products?q=${encodeURIComponent(`E2E ${stamp}`)}`);
    expect(search.json.data.items.map((p: { slug: string }) => p.slug)).toContain(ctx.slug);
    // Le catalogue et les fiches sont dans l'application de bureau : les anciennes pages web y mènent.
    const page = await buyer.call(`/p/${ctx.slug}`);
    expect(page.status).toBe(307);
    expect(page.res.headers.get("location")).toContain("/download");
    expect((await buyer.call(`/marketplace?q=${encodeURIComponent(stamp)}`)).res.headers.get("location")).toContain("/download");
    const detail = await buyer.call(`/api/v1/products/${ctx.slug}`);
    expect(JSON.stringify(detail.json)).not.toContain("payoutWallet");
  });

  it("teste l'IA en démonstration, sans droit d'accès", async () => {
    const r = await buyer.call(`/api/v1/products/${ctx.slug}/run`, { body: { mode: "playground", messages: [{ role: "user", content: "bonjour" }] } });
    expect(r.status).toBe(200);
    expect(r.json.data.output.text).toBe("réponse à « bonjour »");
    const paidMode = await buyer.call(`/api/v1/products/${ctx.slug}/run`, { body: { messages: [{ role: "user", content: "x" }] } });
    expect(paidMode.status).toBe(402);
  });

  it("aucun paiement par carte ; sans trésorerie configurée, le paiement Solana est refusé honnêtement", async () => {
    const card = await buyer.call("/api/v1/orders", { body: { planId: ctx.paidPlanId, provider: "STRIPE" } });
    expect(card.status).toBe(422);
    const r = await buyer.call("/api/v1/orders", { body: { planId: ctx.paidPlanId, provider: "SOLANA" } });
    if (process.env.PLATFORM_TREASURY_ADDRESS) {
      expect(r.status).toBe(200);
      expect(r.json.data.solana.transfers.map((x: { role: string }) => x.role)).toEqual(["creator", "platform"]);
    } else {
      expect(r.status).toBe(503);
      expect(r.json.error.code).toBe("solana_not_configured");
    }
  });

  it("obtient l'offre gratuite, l'utilise jusqu'au quota", async () => {
    const o = await buyer.call("/api/v1/orders", { body: { planId: ctx.freePlanId, provider: "FREE" } });
    expect(o.json.data.order.status).toBe("PAID");
    for (let i = 0; i < 3; i++) {
      const r = await buyer.call(`/api/v1/products/${ctx.slug}/run`, { body: { messages: [{ role: "user", content: `q${i}` }] } });
      expect(r.status).toBe(200);
    }
    const over = await buyer.call(`/api/v1/products/${ctx.slug}/run`, { body: { messages: [{ role: "user", content: "encore" }] } });
    expect(over.status).toBe(402);
    expect((await buyer.call("/dashboard/usage")).status).toBe(200);
  });

  it("appelle l'IA via une clé API ; la clé révoquée est refusée", async () => {
    const forbidden = await buyer.call("/api/v1/developers/keys", { body: { name: "k" } });
    expect(forbidden.status).toBe(403);
    const uid = await userIdOf(buyer);
    await db.userRole.create({ data: { userId: uid, role: "DEVELOPER" } });
    await db.entitlement.updateMany({ where: { userId: uid }, data: { quotaUsed: 0 } });
    const k = await buyer.call("/api/v1/developers/keys", { body: { name: "prod" } });
    expect(k.json.data.key).toMatch(/^aim_/);
    ctx.apiKey = k.json.data.key;
    const anon = new Client();
    const r = await anon.call(`/api/v1/products/${ctx.slug}/run`, { body: { messages: [{ role: "user", content: "via API" }] }, bearer: ctx.apiKey });
    expect(r.status).toBe(200);
    expect(r.json.data.output.text).toBe("réponse à « via API »");
    await buyer.call(`/api/v1/developers/keys/${k.json.data.record.id}`, { method: "DELETE" });
    expect((await anon.call(`/api/v1/products/${ctx.slug}/run`, { body: { messages: [{ role: "user", content: "x" }] }, bearer: ctx.apiKey })).status).toBe(401);
  });

  it("le créateur voit le client et l'activité réelle dans le Studio", async () => {
    expect((await creator.call("/studio")).status).toBe(200);
    const a = await creator.call("/api/v1/studio/analytics?days=7");
    expect(a.json.data.usage.OK.count).toBeGreaterThanOrEqual(5);
    expect((await creator.call("/studio/customers")).status).toBe(200);
    expect((await buyer.call("/admin")).status).toBe(404);
    expect((await admin.call("/admin")).status).toBe(200);
  });
});
