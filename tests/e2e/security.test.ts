/**
 * Sécurité, sur le vrai serveur HTTP : politique de contenu à nonce, en-têtes, confirmation par
 * signature du wallet pour les actions sensibles, clés API qui ne peuvent ni détourner l'argent
 * ni se maintenir après déconnexion.
 *
 *   npm run build && ALLOW_PRIVATE_URLS=true npm start   puis   npm run test:e2e
 */
import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { BASE, Client, makeWallet } from "./helpers";

const db = new PrismaClient();
const user = new Client(`198.51.100.${(Date.now() + 91) % 250}`);
let key = "";

const userId = async () => (await db.walletLink.findUniqueOrThrow({ where: { address: user.wallet.address } })).userId;
async function expireElevation() {
  await db.session.updateMany({ where: { userId: await userId() }, data: { elevatedUntil: new Date(Date.now() - 60_000) } });
}

afterAll(async () => {
  try {
    const id = await userId();
    await db.cliDeviceRequest.deleteMany({ where: { userId: id } });
    await db.user.delete({ where: { id } });
  } finally {
    await db.$disconnect();
  }
});

describe("politique de contenu et en-têtes", () => {
  it("chaque page reçoit un nonce unique ; aucun script inline sans nonce n'est permis", async () => {
    const a = await fetch(`${BASE}/`);
    const b = await fetch(`${BASE}/`);
    const csp = a.headers.get("content-security-policy")!;
    const script = csp.split(";").find((d) => d.trim().startsWith("script-src"))!;
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("'unsafe-inline'");
    const nonce = script.match(/'nonce-([^']+)'/)?.[1];
    expect(nonce).toBeTruthy();
    expect(b.headers.get("content-security-policy")).not.toContain(nonce!);
    const html = await a.text();
    const scripts = html.match(/<script\b[^>]*>/g) ?? [];
    expect(scripts.length).toBeGreaterThan(0);
    for (const tag of scripts) expect(tag).toContain(`nonce="${nonce}"`);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
  });

  it("en-têtes d'isolation ; l'API interdit tout contenu actif", async () => {
    const page = await fetch(`${BASE}/download`);
    expect(page.headers.get("cross-origin-opener-policy")).toBe("same-origin-allow-popups");
    expect(page.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(page.headers.get("permissions-policy")).toContain("camera=()");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    const api = await fetch(`${BASE}/api/v1/health`);
    expect(api.headers.get("content-security-policy")).toBe("default-src 'none'; frame-ancestors 'none'");
  });
});

describe("confirmation par le wallet (actions sensibles)", () => {
  it("permise juste après une signature, refusée une fois la confirmation expirée", async () => {
    await user.login();
    const ok = await user.call("/api/v1/me/email", { body: { email: `sec-${Date.now()}@example.com` } });
    expect(ok.status).toBe(200);
    await expireElevation();
    const refused = await user.call("/api/v1/me/email", { method: "DELETE" });
    expect(refused.status).toBe(401);
    expect(refused.json.error.code).toBe("reauth_required");
    // La page de connexion accepte la reconfirmation d'une session existante.
    expect((await user.call("/login?reauth=1&next=%2Fdashboard")).status).toBe(200);
    // Nouvelle signature : nouvelle session confirmée, l'ancienne est fermée.
    const before = await db.session.count({ where: { userId: await userId(), revokedAt: null } });
    await user.login();
    expect(await db.session.count({ where: { userId: await userId(), revokedAt: null } })).toBe(before);
    expect((await user.call("/api/v1/me/email", { method: "DELETE" })).status).toBe(200);
  });

  it("autoriser un terminal exige une confirmation récente ; l'adresse IP tronquée est affichée", async () => {
    const start = await user.call("/api/v1/cli/device", { body: { clientName: "test sécurité" }, auth: false });
    const req = await db.cliDeviceRequest.findFirstOrThrow({ where: { userCode: start.json.data.userCode } });
    expect(req.requestIp).toBe(`${user.ip.split(".").slice(0, 3).join(".")}.x`);
    await expireElevation();
    expect((await user.call("/api/v1/cli/device/approve", { body: { userCode: start.json.data.userCode, approve: true } })).json.error.code).toBe("reauth_required");
    await user.login();
    expect((await user.call("/api/v1/cli/device/approve", { body: { userCode: start.json.data.userCode, approve: true } })).status).toBe(200);
    key = (await user.call("/api/v1/cli/token", { body: { deviceCode: start.json.data.deviceCode }, auth: false })).json.data.apiKey;
    expect(key).toMatch(/^aim_/);
  });
});

describe("clés API", () => {
  it("ne peuvent pas changer le wallet de réception ; la session doit choisir un wallet lié", async () => {
    await user.call("/api/v1/studio/creator", { body: { handle: `sec-${Date.now().toString(36)}`.slice(0, 30), displayName: "Sécurité" } });
    const other = makeWallet().address;
    const byKey = await user.call("/api/v1/studio/creator", { method: "PATCH", bearer: key, body: { payoutWallet: other } });
    expect(byKey.status).toBe(403);
    expect(byKey.json.error.code).toBe("api_key_not_allowed");
    // Les autres champs du profil restent modifiables par la CLI.
    expect((await user.call("/api/v1/studio/creator", { method: "PATCH", bearer: key, body: { bio: "Profil mis à jour par la CLI" } })).status).toBe(200);
    const unlinked = await user.call("/api/v1/studio/creator", { method: "PATCH", body: { payoutWallet: other } });
    expect(unlinked.status).toBe(422);
    expect(unlinked.json.error.details.payoutWallet).toBe("wallet_not_linked");
    expect((await user.call("/api/v1/studio/creator", { method: "PATCH", body: { payoutWallet: user.wallet.address } })).status).toBe(200);
  });

  it("une clé API ne peut ni administrer, ni créer d'autres clés ; elle se révoque elle-même", async () => {
    expect((await user.call("/api/v1/developers/keys", { bearer: key, body: { name: "pirate" } })).json.error.code).toBe("api_key_not_allowed");
    expect((await user.call("/api/v1/me/email", { bearer: key, body: { email: "x@example.com" } })).json.error.code).toBe("api_key_not_allowed");
    const revoke = await user.call("/api/v1/me/api-key/revoke", { bearer: key, body: {} });
    expect(revoke.json.data.revoked).toBe(true);
    expect((await user.call("/api/v1/me", { bearer: key })).status).toBe(401);
  });
});

describe("révocation par l'utilisateur", () => {
  it("tout compte révoque ses clés d'accès ; le dernier wallet ne peut pas être retiré", async () => {
    await user.login();
    const start = await user.call("/api/v1/cli/device", { body: { clientName: "à révoquer" }, auth: false });
    await user.call("/api/v1/cli/device/approve", { body: { userCode: start.json.data.userCode, approve: true } });
    const k = (await user.call("/api/v1/cli/token", { body: { deviceCode: start.json.data.deviceCode }, auth: false })).json.data.apiKey;
    const record = await db.apiKey.findFirstOrThrow({ where: { userId: await userId(), revokedAt: null, name: { contains: "à révoquer" } } });
    expect((await user.call(`/api/v1/me/api-keys/${record.id}`, { method: "DELETE" })).json.data.revoked).toBe(true);
    expect((await user.call("/api/v1/me", { bearer: k })).status).toBe(401);

    const wallet = await db.walletLink.findFirstOrThrow({ where: { userId: await userId() } });
    const last = await user.call(`/api/v1/me/wallets/${wallet.id}`, { method: "DELETE" });
    expect(last.status).toBe(409);
    expect(last.json.error.code).toBe("last_wallet");
    expect((await user.call("/dashboard/security")).status).toBe(200);
  });
});
