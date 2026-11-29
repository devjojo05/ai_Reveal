/**
 * Parcours essentiel, de bout en bout, sur un vrai serveur HTTP :
 * connexion par wallet (signature réelle ed25519), session, sécurité, admin.
 *
 *   npm run build && ALLOW_PRIVATE_URLS=true npm start   (autre terminal, base démarrée)
 *   npm run test:e2e
 */
import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { BASE, Client } from "./helpers";

const db = new PrismaClient();
const user = new Client();
const intruder = new Client();

afterAll(async () => {
  const links = await db.walletLink.findMany({ where: { address: { in: [user.wallet.address, intruder.wallet.address] } } });
  await db.user.deleteMany({ where: { id: { in: links.map((l) => l.userId) } } });
  await db.$disconnect();
});

describe("parcours essentiel", () => {
  it("le serveur et la base répondent", async () => {
    const { status, json } = await user.call("/api/v1/health");
    expect(status).toBe(200);
    expect(json.database).toBe("ok");
  });

  it("l'accueil s'affiche avec la vraie commission et les en-têtes de sécurité", async () => {
    const { res } = await user.call("/");
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("ai_Reveal");
    expect(html).toMatch(/10\s?%/);
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("x-powered-by")).toBeNull();
  });

  it("les anciennes pages d'inscription par e-mail n'existent plus", async () => {
    expect((await user.call("/signup")).res.headers.get("location")).toContain("/login");
    expect((await user.call("/api/v1/auth/login", { body: { email: "a@b.c", password: "x" } })).status).toBe(404);
    expect((await user.call("/forgot-password")).status).toBe(404);
  });

  it("refuse une demande de connexion venant d'une autre origine (CSRF)", async () => {
    const r = await user.call("/api/v1/auth/wallet", { body: { address: user.wallet.address }, origin: false });
    expect(r.status).toBe(403);
    expect(r.json.error.code).toBe("bad_origin");
  });

  it("refuse une signature produite par un autre wallet", async () => {
    const c = await intruder.call("/api/v1/auth/wallet", { body: { address: user.wallet.address } });
    const r = await intruder.call("/api/v1/auth/wallet", { body: { address: user.wallet.address, nonce: c.json.data.nonce, signature: intruder.wallet.sign(c.json.data.message) } });
    expect(r.status).toBe(401);
    expect(r.json.error.code).toBe("signature_invalid");
    expect(intruder.cookie).toBe("");
  });

  it("la signature du wallet crée le compte et pose un cookie de session HttpOnly", async () => {
    const r = await user.login();
    expect(r.json.data.created).toBe(true);
    expect(r.setCookie).toMatch(/HttpOnly/i);
    expect(r.setCookie).toMatch(/SameSite=lax/i);
    // Production : cookie __Host- (https uniquement, sans domaine, chemin /).
    expect(r.setCookie).toMatch(/^__Host-aim_session=/);
    expect(r.setCookie).toMatch(/Secure/i);
    const me = await user.call("/api/v1/me");
    expect(me.json.data.wallet).toBe(user.wallet.address);
    expect(me.json.data.email).toBeNull();
    expect(me.json.data.roles).toEqual(["USER"]);
  });

  it("une signature ne peut pas être rejouée", async () => {
    const c = await user.call("/api/v1/auth/wallet", { body: { address: user.wallet.address } });
    const body = { address: user.wallet.address, nonce: c.json.data.nonce, signature: user.wallet.sign(c.json.data.message) };
    expect((await user.call("/api/v1/auth/wallet", { body })).status).toBe(200);
    const replay = await intruder.call("/api/v1/auth/wallet", { body });
    expect(replay.status).toBe(400);
    expect(replay.json.error.code).toBe("nonce_invalid");
  });

  it("donne accès au tableau de bord, pas à l'administration ; un visiteur est redirigé", async () => {
    const dash = await user.call("/dashboard");
    expect(dash.status).toBe(200);
    expect(await dash.res.text()).toContain(user.wallet.address);
    expect((await user.call("/admin")).status).toBe(404);
    const patch = await user.call("/api/v1/admin/settings", { method: "PATCH", body: { key: "commission.standard_bps", value: 0 } });
    expect(patch.status).toBe(403);
    const anon = await new Client().call("/dashboard");
    expect(anon.res.headers.get("location")).toContain("/login?next=%2Fdashboard");
  });

  it("l'e-mail facultatif s'ajoute et se retire", async () => {
    const r = await user.call("/api/v1/me/email", { body: { email: `e2e-${Date.now()}@example.com` } });
    expect(r.status).toBe(200);
    expect((await user.call("/api/v1/me")).json.data.email).toMatch(/@example\.com$/);
    expect((await user.call("/api/v1/me/email", { method: "DELETE" })).status).toBe(200);
    expect((await user.call("/api/v1/me")).json.data.email).toBeNull();
  });

  it("un super administrateur modifie la commission, visible immédiatement", async () => {
    const link = await db.walletLink.findUniqueOrThrow({ where: { address: user.wallet.address } });
    await db.userRole.create({ data: { userId: link.userId, role: "SUPER_ADMIN" } });
    const before = (await user.call("/api/v1/admin/settings")).json.data["commission.standard_bps"];
    expect((await user.call("/admin")).status).toBe(200);
    expect((await user.call("/api/v1/admin/settings", { method: "PATCH", body: { key: "commission.standard_bps", value: 99999 } })).status).toBe(422);
    expect((await user.call("/api/v1/admin/settings", { method: "PATCH", body: { key: "commission.standard_bps", value: 1500 } })).status).toBe(200);
    expect(await (await user.call("/")).res.text()).toMatch(/15\s?%/);
    await user.call("/api/v1/admin/settings", { method: "PATCH", body: { key: "commission.standard_bps", value: before } });
  });

  it("la déconnexion invalide la session côté serveur", async () => {
    const old = user.cookie;
    expect((await user.call("/api/v1/auth/logout", { body: {} })).status).toBe(200);
    user.cookie = old;
    expect((await user.call("/api/v1/me")).status).toBe(401);
  });

  it("refuse un corps non JSON ou trop volumineux", async () => {
    const res = await fetch(BASE + "/api/v1/auth/wallet", { method: "POST", headers: { origin: new URL(BASE).origin, "content-type": "text/plain" }, body: "x" });
    expect(res.status).toBe(415);
    const big = await user.call("/api/v1/auth/wallet", { body: { address: "x".repeat(70_000) } });
    expect(big.status).toBe(413);
  });
});
