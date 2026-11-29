import { describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { AuthError, removeEmail, setEmail, verifyEmail, walletChallenge, walletSignIn } from "@/server/auth/service";
import { revokeSession, validateSessionToken } from "@/server/auth/sessions";
import { rateLimit } from "@/server/rate-limit";
import { getSetting, setSetting } from "@/server/settings";
import { makeUser, makeWallet, walletLogin } from "./factory";

let n = 0;
const ctx = () => ({ clientKey: `test-client-${++n}`, userAgent: "vitest" });

async function expectAuthError(p: Promise<unknown>, code: AuthError["code"]) {
  await expect(p).rejects.toSatisfy((e) => e instanceof AuthError && e.code === code);
}

describe("connexion par wallet", () => {
  it("la première signature crée le compte (rôle USER, wallet lié, sans e-mail) et ouvre une session", async () => {
    const r = await walletLogin();
    expect(r.created).toBe(true);
    const user = await db.user.findUniqueOrThrow({ where: { id: r.userId }, include: { roles: true, wallets: true } });
    expect(user.email).toBeNull();
    expect(user.passwordHash).toBeNull();
    expect(user.roles.map((x) => x.role)).toEqual(["USER"]);
    expect(user.wallets.map((w) => w.address)).toEqual([r.wallet.address]);
    expect(user.displayName).toBe(`${r.wallet.address.slice(0, 4)}…${r.wallet.address.slice(-4)}`);
    const session = await validateSessionToken(r.session.token);
    expect(session?.id).toBe(r.userId);
    expect(session?.wallet).toBe(r.wallet.address);
  });

  it("les connexions suivantes retrouvent le même compte", async () => {
    const wallet = makeWallet();
    const a = await walletLogin(wallet);
    const b = await walletLogin(wallet);
    expect(b.created).toBe(false);
    expect(b.userId).toBe(a.userId);
    expect(await db.user.count()).toBe(1);
  });

  it("le message signé contient l'adresse, le domaine et un nonce unique", async () => {
    const w = makeWallet();
    const c1 = await walletChallenge(w.address, ctx());
    const c2 = await walletChallenge(w.address, ctx());
    expect(c1.message).toContain(w.address);
    expect(c1.message).toContain("localhost:3000");
    expect(c1.message).toContain(c1.nonce);
    expect(c1.nonce).not.toBe(c2.nonce);
  });

  it("refuse le rejeu d'une signature (nonce à usage unique)", async () => {
    const w = makeWallet();
    const c = await walletChallenge(w.address, ctx());
    const body = { address: w.address, nonce: c.nonce, signature: w.sign(c.message) };
    await walletSignIn(body, ctx());
    await expectAuthError(walletSignIn(body, ctx()), "nonce_invalid");
  });

  it("refuse une signature produite par un autre wallet", async () => {
    const victim = makeWallet();
    const attacker = makeWallet();
    const c = await walletChallenge(victim.address, ctx());
    await expectAuthError(walletSignIn({ address: victim.address, nonce: c.nonce, signature: attacker.sign(c.message) }, ctx()), "signature_invalid");
    expect(await db.user.count()).toBe(0);
  });

  it("refuse un nonce émis pour une autre adresse, un nonce expiré, une adresse invalide", async () => {
    const a = makeWallet();
    const b = makeWallet();
    const c = await walletChallenge(a.address, ctx());
    await expectAuthError(walletSignIn({ address: b.address, nonce: c.nonce, signature: b.sign(c.message) }, ctx()), "nonce_invalid");

    const c2 = await walletChallenge(a.address, ctx());
    await db.authToken.updateMany({ where: { purpose: "WALLET_NONCE", usedAt: null }, data: { expiresAt: new Date(Date.now() - 1) } });
    await expectAuthError(walletSignIn({ address: a.address, nonce: c2.nonce, signature: a.sign(c2.message) }, ctx()), "nonce_invalid");

    await expectAuthError(walletChallenge("pas-une-adresse", ctx()), "wallet_invalid");
  });

  it("un compte suspendu ne peut plus se connecter et ses sessions sont invalides", async () => {
    const r = await walletLogin();
    await db.user.update({ where: { id: r.userId }, data: { status: "SUSPENDED" } });
    expect(await validateSessionToken(r.session.token)).toBeNull();
    await expectAuthError(walletLogin(r.wallet), "account_suspended");
  });

  it("respecte la fermeture des inscriptions, sans bloquer les comptes existants", async () => {
    const existing = await walletLogin();
    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    await setSetting("signup.enabled", false, admin.id);
    await expectAuthError(walletLogin(), "signup_disabled");
    expect((await walletLogin(existing.wallet)).userId).toBe(existing.userId);
  });

  it("la déconnexion révoque la session ; une session expirée est refusée", async () => {
    const a = await walletLogin();
    await revokeSession(a.session.token);
    expect(await validateSessionToken(a.session.token)).toBeNull();
    const b = await walletLogin();
    await db.session.updateMany({ where: { userId: b.userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await validateSessionToken(b.session.token)).toBeNull();
  });

  it("limite les demandes de connexion en rafale", async () => {
    const c = ctx();
    const w = makeWallet();
    for (let i = 0; i < 30; i++) await walletChallenge(w.address, c);
    await expectAuthError(walletChallenge(w.address, c), "rate_limited");
  });
});

describe("e-mail facultatif", () => {
  async function lastToken(email: string) {
    const msg = await db.emailMessage.findFirstOrThrow({ where: { to: email }, orderBy: { createdAt: "desc" } });
    return decodeURIComponent(msg.body!.match(/verify-email\?token=(\S+)/)![1]!);
  }

  it("ajout, confirmation par lien, retrait", async () => {
    const r = await walletLogin();
    expect((await setEmail(r.userId, "Ada@Example.com")).emailDelivered).toBe(false);
    expect((await db.user.findUniqueOrThrow({ where: { id: r.userId } })).email).toBe("ada@example.com");
    const token = await lastToken("ada@example.com");
    await verifyEmail({ token });
    expect((await validateSessionToken(r.session.token))?.emailVerified).toBe(true);
    await expectAuthError(verifyEmail({ token }), "token_invalid");
    await removeEmail(r.userId);
    expect((await db.user.findUniqueOrThrow({ where: { id: r.userId } })).email).toBeNull();
  });

  it("refuse un e-mail invalide ou déjà utilisé par un autre compte", async () => {
    const a = await walletLogin();
    const b = await walletLogin();
    await expectAuthError(setEmail(a.userId, "pas-un-email"), "validation");
    await setEmail(a.userId, "pris@example.com");
    await expectAuthError(setEmail(b.userId, "PRIS@example.com"), "email_taken");
  });
});

describe("limitation de débit", () => {
  it("compte de façon atomique, y compris en parallèle", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => rateLimit("parallel", 5, 60_000)));
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
  });

  it("repart à zéro quand la fenêtre expire", async () => {
    await rateLimit("window", 1, 60_000);
    expect((await rateLimit("window", 1, 60_000)).allowed).toBe(false);
    await db.rateLimitBucket.update({ where: { key: "window" }, data: { expiresAt: new Date(Date.now() - 1) } });
    expect((await rateLimit("window", 1, 60_000)).allowed).toBe(true);
  });
});

describe("réglages de la plateforme", () => {
  it("commission par défaut de 10 %, modifiable, validée et auditée", async () => {
    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    expect(await getSetting("commission.standard_bps")).toBe(1000);
    await setSetting("commission.standard_bps", 1250, admin.id);
    expect(await getSetting("commission.standard_bps")).toBe(1250);
    await expect(setSetting("commission.standard_bps", 9000, admin.id)).rejects.toThrow();
    await expect(setSetting("commission.standard_bps", 10.5, admin.id)).rejects.toThrow();
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "admin.setting_updated" } });
    expect(log.metadata).toEqual({ from: 1000, to: 1250 });
  });
});
