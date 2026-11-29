/**
 * La CLI « aimarket », de bout en bout : le vrai binaire construit
 * (npm run cli:build), contre le vrai serveur (ALLOW_PRIVATE_URLS=true npm start).
 *
 *   connexion par le navigateur (device flow, approuvée par une session wallet)
 *   → init → deploy --submit (boutique, image, connecteur, fiche, version, offres)
 *   → status / test / logs → redéploiement idempotent → changement de version.
 *
 * Le « modèle » est un faux serveur compatible OpenAI sur 127.0.0.1.
 */
import "dotenv/config";
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { BASE, Client } from "./helpers";

const CLI = path.resolve(import.meta.dirname, "../../cli/dist/aimarket.mjs");
const db = new PrismaClient();
const stamp = Date.now().toString(36);
const dev = new Client(`198.51.100.${(Date.now() + 7) % 250}`);
let model: Server;
let modelUrl = "";
let home = "";
let project = "";
const seen: string[] = [];

// PNG minimal valide (1×1).
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

function cli(args: string[], opts: { onStdout?: (chunk: string) => void } = {}): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = { ...process.env, AIMARKET_HOME: home, AIMARKET_URL: BASE, NO_COLOR: "1" };
    delete env.AIMARKET_API_KEY;
    const child = spawn(process.execPath, [CLI, ...args], { cwd: project, env });
    let out = "";
    let err = "";
    child.stdout.on("data", (d: Buffer) => {
      out += d.toString();
      opts.onStdout?.(out);
    });
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("close", (code) => resolve({ code: code ?? 1, out, err }));
  });
}

const manifest = (over: Record<string, unknown> = {}) => ({
  name: `IA CLI ${stamp}`,
  tagline: "Publiée depuis un terminal",
  description: "file:README.md",
  type: "ASSISTANT",
  logo: "logo.png",
  features: ["Répond vite", "Reste concise"],
  demo: true,
  api: true,
  store: { handle: `cli-${stamp}`.slice(0, 30), name: "Boutique CLI" },
  connector: { kind: "OPENAI_COMPATIBLE", baseUrl: modelUrl, model: "m", secretEnv: "MODEL_KEY" },
  version: "1.0.0",
  config: { systemPrompt: "file:prompt.md", maxTokens: 200 },
  plans: [
    { name: "Gratuit", kind: "FREE", requestQuota: 5 },
    { name: "Pro", kind: "SUBSCRIPTION", currency: "USDC", price: "9.90", interval: "MONTH", requestQuota: 100, apiAccess: true },
  ],
  ...over,
});
const writeManifest = (over?: Record<string, unknown>) => writeFile(path.join(project, "aimarket.json"), JSON.stringify(manifest(over), null, 2));

beforeAll(async () => {
  model = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const parsed = JSON.parse(body || "{}") as { messages?: { content: string }[] };
      seen.push(req.headers.authorization ?? "");
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { content: `réponse à « ${parsed.messages?.at(-1)?.content} »` } }], usage: { prompt_tokens: 9, completion_tokens: 4 } }));
    });
  });
  await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
  modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
  home = await mkdtemp(path.join(os.tmpdir(), "aim-home-"));
  project = await mkdtemp(path.join(os.tmpdir(), "aim-proj-"));
});

afterAll(async () => {
  try {
    const links = await db.walletLink.findMany({ where: { address: dev.wallet.address } });
    const ids = links.map((l) => l.userId);
    const creators = await db.creatorProfile.findMany({ where: { userId: { in: ids } }, select: { id: true } });
    await db.usageEvent.deleteMany({ where: { product: { creatorId: { in: creators.map((c) => c.id) } } } });
    await db.product.deleteMany({ where: { creatorId: { in: creators.map((c) => c.id) } } });
    await db.cliDeviceRequest.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  } finally {
    await db.$disconnect();
    await new Promise<void>((r) => model.close(() => r()));
    await rm(home, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  }
});

describe("CLI aimarket", () => {
  it("affiche sa version et son aide ; refuse une commande inconnue", async () => {
    expect((await cli(["--version"])).out.trim()).toMatch(/^\d+\.\d+\.\d+$/);
    expect((await cli(["help"])).out).toContain("aimarket deploy");
    expect((await cli(["n-existe-pas"])).code).toBe(1);
  });

  it("se connecte par le navigateur : le code est approuvé par la session wallet, la clé est enregistrée", async () => {
    await dev.login();
    let approved = false;
    const r = await cli(["login", "--no-browser"], {
      onStdout: (out) => {
        const code = out.match(/code=([A-Z0-9]{4}-[A-Z0-9]{4})/)?.[1];
        if (code && !approved) {
          approved = true;
          void dev.call("/api/v1/cli/device/approve", { body: { userCode: code, approve: true } }).then((a) => expect(a.status).toBe(200));
        }
      },
    });
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toContain("Connecté en tant que");
    const cfg = JSON.parse(await readFile(path.join(home, ".aimarket", "config.json"), "utf8"));
    expect(cfg.profiles[BASE].apiKey).toMatch(/^aim_/);
    expect((await cli(["whoami"])).out).toContain(dev.wallet.address);
  }, 60_000);

  it("init crée un projet ; validate vérifie localement, sans rien envoyer", async () => {
    const r = await cli(["init", "--name", "Essai"]);
    expect(r.code).toBe(0);
    expect(await readFile(path.join(project, ".gitignore"), "utf8")).toContain(".env");
    await writeFile(path.join(project, "README.md"), "Une IA publiée depuis la ligne de commande, testée de bout en bout.");
    await writeFile(path.join(project, "prompt.md"), "Tu es un assistant de test.");
    await writeFile(path.join(project, "logo.png"), PNG);
    await writeManifest();
    const missing = await cli(["validate"]);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain("MODEL_KEY");
    await writeFile(path.join(project, ".env"), "MODEL_KEY=sk-cli-e2e-123456\n");
    const v = await cli(["validate"]);
    expect(v.code).toBe(0);
    expect(v.out).not.toContain("sk-cli-e2e");
  });

  it("deploy --submit publie tout : boutique, image, connecteur chiffré, fiche, version, offres", async () => {
    const r = await cli(["deploy", "--submit"]);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toContain("boutique ouverte");
    expect(r.out).toContain("image envoyée");
    expect(r.out).toContain("version 1.0.0 créée");
    expect(r.out).toMatch(/PENDING_REVIEW|PUBLISHED/);

    const state = JSON.parse(await readFile(path.join(project, ".aimarket", "state.json"), "utf8"));
    const p = await db.product.findUniqueOrThrow({ where: { id: state.productId }, include: { plans: true, versions: true } });
    expect(p.logoUrl).toMatch(/^\/api\/v1\/files\/.+\.png$/);
    expect(p.plans.map((x) => [x.name, x.kind, x.priceAmount]).sort()).toEqual([["Gratuit", "FREE", 0n], ["Pro", "SUBSCRIPTION", 9_900_000n]]);
    expect(p.versions).toHaveLength(1);
    const conn = await db.connector.findUniqueOrThrow({ where: { id: state.connectorId } });
    expect(conn.secretEncrypted).toBeTruthy();
    expect(conn.secretEncrypted).not.toContain("sk-cli-e2e");
    const logo = await fetch(BASE + p.logoUrl!);
    expect(logo.headers.get("content-type")).toBe("image/png");
  }, 60_000);

  it("status, test (avec la clé du fournisseur) et logs", async () => {
    const s = await cli(["status"]);
    expect(s.code).toBe(0);
    expect(s.out).toContain("1.0.0");
    expect(s.out).toContain("9.9 USDC/mois");
    const t = await cli(["test", "Bonjour"]);
    expect(t.code).toBe(0);
    expect(t.out).toContain("réponse à « Bonjour »");
    expect(seen.at(-1)).toBe("Bearer sk-cli-e2e-123456");
    const l = await cli(["logs"]);
    expect(l.out).toContain("OK");
  }, 60_000);

  it("redéploiement sans changement : idempotent (aucune image renvoyée, version inchangée)", async () => {
    const r = await cli(["deploy"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("version 1.0.0 inchangée");
    expect(r.out).not.toContain("image envoyée");
  }, 60_000);

  it("une configuration modifiée exige une nouvelle version ; l'offre retirée est désactivée", async () => {
    await writeFile(path.join(project, "prompt.md"), "Tu es un assistant de test, version 2.");
    const refused = await cli(["deploy"]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("incrémentez");

    await writeManifest({ version: "1.1.0", plans: [{ name: "Gratuit", kind: "FREE", requestQuota: 5 }] });
    const r = await cli(["deploy"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("version 1.1.0 créée");
    expect(r.err).toContain("« Pro »");
    const state = JSON.parse(await readFile(path.join(project, ".aimarket", "state.json"), "utf8"));
    const p = await db.product.findUniqueOrThrow({ where: { id: state.productId }, include: { plans: true, activeVersion: true } });
    expect(p.activeVersion?.version).toBe("1.1.0");
    expect(p.plans.find((x) => x.name === "Pro")?.active).toBe(false);
  }, 60_000);

  it("une clé limitée à « run » ne peut pas publier ; logout oublie la clé", async () => {
    const created = await dev.call("/api/v1/developers/keys", { body: { name: "app seule", scopes: ["run"] } });
    expect(created.status).toBe(200);
    const env = { ...process.env, AIMARKET_HOME: home, AIMARKET_URL: BASE, AIMARKET_API_KEY: created.json.data.key, NO_COLOR: "1" };
    const r = await new Promise<{ code: number; err: string }>((resolve) => {
      const c = spawn(process.execPath, [CLI, "deploy"], { cwd: project, env });
      let err = "";
      c.stderr.on("data", (d: Buffer) => (err += d.toString()));
      c.on("close", (code) => resolve({ code: code ?? 1, err }));
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain("studio");

    expect((await cli(["logout"])).code).toBe(0);
    const w = await cli(["whoami"]);
    expect(w.code).toBe(1);
    expect(w.err).toContain("aimarket login");
  }, 60_000);
});
