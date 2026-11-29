import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { runProduct, RunError } from "@/server/ai/run";
import { createOrder, fulfillOrder } from "@/server/billing/orders";
import { signRequest } from "@/server/ai/connectors";
import { billInfraCostsForDay } from "@/server/ai/infra-billing";
import { balancesFor } from "@/server/billing/ledger";
import { authenticateApiKey, createApiKey, revokeApiKey } from "@/server/developers/api-keys";
import { makeCreator, makePlan, makeProduct, makeUser } from "./factory";

/**
 * Faux serveur de modèle LOCAL, utilisé uniquement par les tests : il imite
 * l'API compatible OpenAI et un serveur de créateur signé. Il permet de
 * vérifier toute la chaîne (accès, quotas, journalisation, coûts) sans appeler
 * de vrai fournisseur.
 */
let server: Server;
let base = "";
const seen: { path: string; auth?: string; signature?: string; body: string }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ path: req.url ?? "", auth: req.headers.authorization, signature: req.headers["aim-signature"] as string, body });
      res.setHeader("content-type", "application/json");
      if (req.url === "/v1/chat/completions") {
        const { messages } = JSON.parse(body);
        res.end(JSON.stringify({ choices: [{ message: { content: `écho: ${messages.at(-1).content}` } }], usage: { prompt_tokens: 1000, completion_tokens: 500 } }));
      } else if (req.url === "/hook") {
        res.end(JSON.stringify({ output: { images: ["a.png", "b.png"] }, usage: { units: 2, costMicros: 1500 } }));
      } else if (req.url === "/fail/chat/completions") {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: { message: "panne" } }));
      } else {
        res.statusCode = 404;
        res.end("{}");
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const ask = (content = "bonjour") => ({ messages: [{ role: "user", content }] });

async function customer(productId: string, quota = 3) {
  const plan = await makePlan(productId, { requestQuota: quota });
  const buyer = await makeUser();
  const o = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" });
  await fulfillOrder(o.id, { providerRef: `pi_${o.id}` });
  return buyer;
}

describe("exécution des IA", () => {
  it("exécute via un connecteur compatible OpenAI, consomme le quota, journalise sans stocker le contenu", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id, { baseUrl: `${base}/v1`, secret: "sk-creator-secret" });
    const buyer = await customer(product.id, 2);

    const r = await runProduct(product.id, { userId: buyer.id }, ask("salut"));
    expect(r.output).toEqual({ type: "text", text: "écho: salut" });
    expect(seen.at(-1)!.auth).toBe("Bearer sk-creator-secret");
    expect(JSON.parse(seen.at(-1)!.body).messages[0]).toEqual({ role: "system", content: "Tu es un test." });

    await runProduct(product.id, { userId: buyer.id }, ask());
    await expect(runProduct(product.id, { userId: buyer.id }, ask())).rejects.toMatchObject({ code: "no_access_or_quota", status: 402 });

    const events = await db.usageEvent.findMany({ where: { userId: buyer.id }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => e.status)).toEqual(["OK", "OK", "QUOTA_EXCEEDED"]);
    expect(events[0]!.inputTokens).toBe(1000);
    expect(events[0]!.inputChars).toBe(5);
    expect(JSON.stringify(events)).not.toContain("salut");
  });

  it("refuse sans droit d'accès, rend l'unité si le fournisseur échoue", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id, { baseUrl: `${base}/fail` });
    await expect(runProduct(product.id, { userId: (await makeUser()).id }, ask())).rejects.toMatchObject({ code: "no_access_or_quota" });

    const buyer = await customer(product.id, 1);
    await expect(runProduct(product.id, { userId: buyer.id }, ask())).rejects.toMatchObject({ code: "provider_error" });
    const ent = await db.entitlement.findFirstOrThrow({ where: { userId: buyer.id } });
    expect(ent.quotaUsed).toBe(0);
  });

  it("serveur du créateur : requête signée HMAC, unités multiples facturées", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id, { baseUrl: `${base}/hook`, kind: "HTTP_WEBHOOK", secret: "hmac-secret" });
    const buyer = await customer(product.id, 10);
    const r = await runProduct(product.id, { userId: buyer.id }, ask());
    expect(r.output).toEqual({ type: "json", data: { images: ["a.png", "b.png"] } });
    expect(r.usage.units).toBe(2);
    const req = seen.at(-1)!;
    const [, ts, sig] = req.signature!.match(/^t=(\d+),v1=([a-f0-9]+)$/)!;
    expect(sig).toBe(signRequest("hmac-secret", Number(ts), req.body));
    expect((await db.entitlement.findFirstOrThrow({ where: { userId: buyer.id } })).quotaUsed).toBe(2);
  });

  it("démonstration : limitée par jour, sans droit d'accès", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id, { baseUrl: `${base}/v1` });
    const visitor = await makeUser();
    for (let i = 0; i < 5; i++) await runProduct(product.id, { userId: visitor.id }, ask(), "playground");
    await expect(runProduct(product.id, { userId: visitor.id }, ask(), "playground")).rejects.toMatchObject({ code: "demo_quota_exceeded" });
  });

  it("valide les entrées", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id, { baseUrl: `${base}/v1` });
    await expect(runProduct(product.id, { userId: "x" }, { messages: [] })).rejects.toBeInstanceOf(RunError);
    await expect(runProduct(product.id, { userId: "x" }, { messages: [{ role: "assistant", content: "x" }] })).rejects.toMatchObject({ code: "last_message_must_be_user" });
  });

  it("fournisseur partenaire : coût réel calculé, puis imputé au créateur une fois par jour", async () => {
    process.env.TEST_PROVIDER_KEY = "sk-platform";
    const provider = await db.provider.create({
      data: { slug: "local", name: "Local", kind: "OPENAI_COMPATIBLE", baseUrl: `${base}/v1`, apiKeyEnv: "TEST_PROVIDER_KEY", defaultModel: "m", inputMicrosPerMTok: 3_000_000n, outputMicrosPerMTok: 15_000_000n },
    });
    const { creator } = await makeCreator();
    const { product, connector } = await makeProduct(creator.id);
    await db.connector.update({ where: { id: connector.id }, data: { kind: "PLATFORM_PROVIDER", providerId: provider.id, baseUrl: null } });
    const buyer = await customer(product.id, 10);
    for (let i = 0; i < 4; i++) await runProduct(product.id, { userId: buyer.id }, ask());
    const ev = await db.usageEvent.findFirstOrThrow({ where: { userId: buyer.id, status: "OK" } });
    expect(ev.costMicros).toBe(10_500n); // 1000 × 3 $/M + 500 × 15 $/M = 0,0105 $
    expect(seen.at(-1)!.auth).toBe("Bearer sk-platform");

    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await db.usageEvent.updateMany({ where: { userId: buyer.id }, data: { createdAt: new Date(`${yesterday}T12:00:00Z`) } });
    expect(await billInfraCostsForDay(yesterday)).toBe(1);
    expect(await billInfraCostsForDay(yesterday)).toBe(0);
    const usdc = (await balancesFor("creator", creator.id)).find((b) => b.currency === "USDC");
    expect(usdc!.balance).toBe(-42_000n); // 4 × 10 500 µ$ = 0,042 USDC exactement, dû par le créateur
  });
});

describe("clés API", () => {
  it("authentifie, limite et révoque", async () => {
    const user = await makeUser();
    const { key, record } = await createApiKey(user.id, { name: "prod", rateLimitPerMin: 2 });
    expect(key.startsWith("aim_")).toBe(true);
    expect(await db.apiKey.count({ where: { keyHash: key } })).toBe(0);
    expect(await authenticateApiKey(`Bearer ${key}`)).toMatchObject({ userId: user.id, apiKeyId: record.id, perMinute: 2 });
    expect(await authenticateApiKey(`Bearer aim_${"x".repeat(43)}`)).toBeNull();
    expect(await authenticateApiKey(key)).toBeNull();

    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id, { baseUrl: `${base}/v1` });
    const plan = await makePlan(product.id, { requestQuota: 10 });
    const o = await createOrder(user.id, { planId: plan.id, provider: "SOLANA" });
    await fulfillOrder(o.id, { providerRef: "pi_api" });
    const actor = (await authenticateApiKey(`Bearer ${key}`))!;
    await expect(runProduct(product.id, actor, ask())).rejects.toMatchObject({ code: "api_disabled" });
    await db.product.update({ where: { id: product.id }, data: { apiEnabled: true } });
    await runProduct(product.id, actor, ask());
    await runProduct(product.id, actor, ask());
    await expect(runProduct(product.id, actor, ask())).rejects.toMatchObject({ code: "rate_limited" });

    await revokeApiKey(user.id, record.id);
    expect(await authenticateApiKey(`Bearer ${key}`)).toBeNull();
  });
});
