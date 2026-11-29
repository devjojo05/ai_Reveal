import { describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { createOrder, fulfillOrder } from "@/server/billing/orders";
import { setSetting } from "@/server/settings";
import { apply, grantMember, programOverview, ProgramError, redeemCode, reviewApplication, setVanityCode, withdraw } from "@/server/program/program";
import { searchProducts, searchSchema } from "@/server/catalog/catalog";
import { makeCreator, makePlan, makeProduct, makeUser } from "./factory";

const form = (track: "CREATOR" | "AMBASSADOR", over: Record<string, unknown> = {}) => ({
  track,
  links: ["https://example.invalid/@exemple"],
  contact: "contact@example.invalid",
  audience: 12000,
  languages: ["fr"],
  message: "Je publie des tutoriels sur les IA locales chaque semaine.",
  acceptTerms: true,
  ...over,
});

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e) => e instanceof ProgramError && e.code === code);
}

describe("programme créateur : candidatures", () => {
  it("valide le formulaire, refuse un doublon en attente, permet de retirer puis de recandidater", async () => {
    const user = await makeUser();
    await expect(apply(user.id, form("AMBASSADOR", { links: ["http://pas-https.example"] }))).rejects.toThrow();
    await expect(apply(user.id, form("AMBASSADOR", { acceptTerms: false }))).rejects.toThrow();
    await expect(apply(user.id, form("AMBASSADOR", { message: "court" }))).rejects.toThrow();
    const a = await apply(user.id, form("AMBASSADOR"));
    expect(a.status).toBe("PENDING");
    await expectCode(apply(user.id, form("AMBASSADOR")), "application_pending");
    expect((await withdraw(user.id, "AMBASSADOR")).status).toBe("WITHDRAWN");
    expect((await apply(user.id, form("AMBASSADOR"))).status).toBe("PENDING");
  });

  it("refus : motif visible par le candidat, nouvelle candidature seulement après 30 jours", async () => {
    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    const user = await makeUser();
    const a = await apply(user.id, form("CREATOR"));
    await reviewApplication(admin.id, a.id, { decision: "REJECT", note: "Liens introuvables" });
    const o = await programOverview(user.id);
    expect(o.applications[0]!.reviewNote).toBe("Liens introuvables");
    await expectCode(apply(user.id, form("CREATOR")), "reapply_too_soon");
    await db.programApplication.update({ where: { id: a.id }, data: { reviewedAt: new Date(Date.now() - 31 * 86_400_000) } });
    expect((await apply(user.id, form("CREATOR"))).status).toBe("PENDING");
  });

  it("places de fondateurs limitées, même avec deux validations simultanées", async () => {
    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    await setSetting("program.founder_slots", 1, admin.id);
    const [u1, u2] = await Promise.all([makeUser(), makeUser()]);
    const [a1, a2] = await Promise.all([apply(u1.id, form("CREATOR")), apply(u2.id, form("CREATOR"))]);
    const results = await Promise.allSettled([reviewApplication(admin.id, a1.id, { decision: "ACCEPT" }), reviewApplication(admin.id, a2.id, { decision: "ACCEPT" })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.programApplication.count({ where: { status: "ACCEPTED" } })).toBe(1);
    const u3 = await makeUser();
    await expectCode(apply(u3.id, form("CREATOR")), "program_full");
  });

  it("candidatures fermées par l'administration", async () => {
    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    await setSetting("program.enabled", false, admin.id);
    const user = await makeUser();
    await expectCode(apply(user.id, form("AMBASSADOR")), "program_closed");
  });
});

describe("programme créateur : avantages", () => {
  it("un créateur fondateur paie la commission réduite, et seulement pendant la durée prévue", async () => {
    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    const { user: creatorUser, creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { priceAmount: 10_000n });
    const a = await apply(creatorUser.id, form("CREATOR"));
    await reviewApplication(admin.id, a.id, { decision: "ACCEPT" });

    const buyer = await makeUser();
    const order = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" });
    expect(order.commissionBps).toBe(500);
    await fulfillOrder(order.id, { providerRef: "sig_founder" });
    expect((await db.ledgerAccount.findUniqueOrThrow({ where: { code: "platform:commission:USDC" } })).balance).toBe(500n);

    const list = await searchProducts(searchSchema.parse({}));
    expect(list.items.find((p) => p.id === product.id)!.creator.founder).toBe(true);

    await db.programApplication.update({ where: { id: a.id }, data: { benefitsUntil: new Date(Date.now() - 1000) } });
    const buyer2 = await makeUser();
    expect((await createOrder(buyer2.id, { planId: plan.id, provider: "SOLANA" })).commissionBps).toBe(1000);
  });

  it("un ambassadeur reçoit sa part majorée sur les achats des personnes qu'il amène", async () => {
    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { priceAmount: 10_000n });
    const ambassador = await makeUser();
    const a = await apply(ambassador.id, form("AMBASSADOR"));
    await reviewApplication(admin.id, a.id, { decision: "ACCEPT" });

    const buyer = await makeUser();
    await db.referral.create({ data: { referrerId: ambassador.id, referredUserId: buyer.id } });
    const order = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" });
    expect(order.total).toBe(9500n);
    expect(order.discount).toBe(500n);
    await fulfillOrder(order.id, { providerRef: "sig_amb" });
    const com = await db.affiliateCommission.findFirstOrThrow({ where: { orderId: order.id, program: "PLATFORM" } });
    expect(Number(com.amount)).toBeGreaterThanOrEqual(299);
    expect(Number(com.amount)).toBeLessThanOrEqual(301);
    const sale = await db.ledgerTransaction.findUniqueOrThrow({ where: { idempotencyKey: `sale:${order.id}` }, include: { entries: { include: { account: true } } } });
    const creatorNet = sale.entries.find((e) => e.account.code.startsWith("creator:"))!.amount;
    expect(Number(creatorNet)).toBeGreaterThanOrEqual(8999);
    expect(Number(creatorNet)).toBeLessThanOrEqual(9001);
    expect(com.status).toBe("PENDING");

    const o = await programOverview(ambassador.id);
    expect(o.referral!.signups).toBe(1);
    expect(o.referral!.conversions).toBe(1);
    expect(Number(o.referral!.totals.USDC!.PENDING)).toBeGreaterThanOrEqual(299);
  });

  it("sans programme, l'affiliation reste au taux standard", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { priceAmount: 10_000n });
    const referrer = await makeUser();
    const buyer = await makeUser();
    await db.referral.create({ data: { referrerId: referrer.id, referredUserId: buyer.id } });
    const order = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" });
    expect(order.total).toBe(10_000n);
    await fulfillOrder(order.id, { providerRef: "sig_std" });
    expect((await db.affiliateCommission.findFirstOrThrow({ where: { orderId: order.id } })).amount).toBe(200n);
  });
});

describe("programme créateur : codes", () => {
  it("code personnalisé réservé aux ambassadeurs, unique, format contrôlé", async () => {
    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    const [amb1, amb2, other] = await Promise.all([makeUser(), makeUser(), makeUser()]);
    await expectCode(setVanityCode(other.id, { code: "JOJO" }), "not_ambassador");
    for (const u of [amb1, amb2]) {
      const a = await apply(u.id, form("AMBASSADOR"));
      await reviewApplication(admin.id, a.id, { decision: "ACCEPT" });
    }
    await expectCode(setVanityCode(amb1.id, { code: "jo jo" }), "referral_code_invalid");
    await expectCode(setVanityCode(amb1.id, { code: "admin" }), "code_reserved");
    expect(await setVanityCode(amb1.id, { code: "jojo" })).toEqual({ code: "JOJO" });
    await expectCode(setVanityCode(amb2.id, { code: "JOJO" }), "code_taken");
    expect((await programOverview(amb1.id)).referral!.link).toMatch(/\/r\/JOJO$/);
  });

  it("un nouveau compte peut saisir un code une fois, avant son premier achat et dans les 14 jours", async () => {
    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    const amb = await makeUser();
    const a = await apply(amb.id, form("AMBASSADOR"));
    await reviewApplication(admin.id, a.id, { decision: "ACCEPT" });
    await setVanityCode(amb.id, { code: "LANCEMENT" });

    const fresh = await makeUser();
    expect((await programOverview(fresh.id)).redeem.allowed).toBe(true);
    await expectCode(redeemCode(fresh.id, { code: "INCONNU1" }), "code_unknown");
    await expectCode(redeemCode(amb.id, { code: "LANCEMENT" }), "own_code");
    expect(await redeemCode(fresh.id, { code: "lancement" })).toEqual({ ok: true });
    await expectCode(redeemCode(fresh.id, { code: "LANCEMENT" }), "already_referred");
    expect((await programOverview(fresh.id)).redeem.allowed).toBe(false);

    const old = await makeUser();
    await db.user.update({ where: { id: old.id }, data: { createdAt: new Date(Date.now() - 15 * 86_400_000) } });
    await expectCode(redeemCode(old.id, { code: "LANCEMENT" }), "redeem_too_late");
  });
});

describe("programme créateur : administration", () => {
  it("contact obligatoire, code de preuve fourni, candidature retirée acceptable, retrait d'un membre", async () => {
    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    const user = await makeUser();
    await expect(apply(user.id, form("AMBASSADOR", { contact: "" }))).rejects.toThrow();
    expect((await programOverview(user.id)).proofCode).toMatch(/^aireveal-[0-9a-f]{8}$/);
    const a = await apply(user.id, form("AMBASSADOR"));
    expect(a.proofFound).toBe(false);
    await withdraw(user.id, "AMBASSADOR");
    expect((await reviewApplication(admin.id, a.id, { decision: "ACCEPT" })).status).toBe("ACCEPTED");
    expect((await reviewApplication(admin.id, a.id, { decision: "REVOKE", note: "spam" })).status).toBe("REJECTED");
    expect((await programOverview(user.id)).referral).toBeNull();
  });

  it("ajout direct d'un membre par son wallet", async () => {
    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    const user = await makeUser();
    const wallet = "So11111111111111111111111111111111111111112";
    await db.walletLink.create({ data: { userId: user.id, address: wallet, verifiedAt: new Date() } });
    await expectCode(grantMember(admin.id, { wallet: "Inconnu1111111111111111111111111111111111111", track: "AMBASSADOR" }), "wallet_unknown");
    expect((await grantMember(admin.id, { wallet, track: "AMBASSADOR" })).status).toBe("ACCEPTED");
    await expectCode(grantMember(admin.id, { wallet, track: "AMBASSADOR" }), "already_member");
  });
});
