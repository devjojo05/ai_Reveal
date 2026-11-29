import { describe, expect, it } from "vitest";
import { Keypair } from "@solana/web3.js";
import { db } from "@/server/db";
import {
  becomeCreator, createConnector, createProduct, createVersion, requestPayout, setCustomDomain,
  StudioError, submitForReview, upsertDiscount, upsertPlan, verifyCustomDomain, updateCreatorProfile,
} from "@/server/studio/studio";
import { moderateProduct, processPayout, setUserStatus, createReport, openDispute, resolveDispute } from "@/server/admin/admin";
import { createOrder, fulfillOrder } from "@/server/billing/orders";
import { accounts, balancesFor, post, trialBalance } from "@/server/billing/ledger";
import { searchProducts, upsertReview, toggleFavorite } from "@/server/catalog/catalog";
import { creatorAnalytics } from "@/server/studio/analytics";
import { exportUserData, deleteAccount } from "@/server/account/account";
import { setEmail } from "@/server/auth/service";
import { validateSessionToken } from "@/server/auth/sessions";
import { makeCreator, makePlan, makeProduct, makeUser, walletLogin } from "./factory";

async function expectStudio(p: Promise<unknown>, code: string, field?: string) {
  await expect(p).rejects.toSatisfy((e) => e instanceof StudioError && e.code === code && (!field || Boolean(e.details?.[field])));
}

const productInput = {
  name: "Rédacteur Pro",
  tagline: "Rédige vos articles en un clic",
  description: "Un assistant de rédaction qui produit des articles structurés et sourcés.",
  type: "ASSISTANT",
  features: ["Articles", "Résumés"],
};

describe("Creator Studio", () => {
  it("ouvre une boutique sans e-mail (le wallet suffit), avec un identifiant valide et libre", async () => {
    const u = (await db.user.findUniqueOrThrow({ where: { id: (await walletLogin()).userId } }));
    await expectStudio(becomeCreator(u.id, { handle: "admin", displayName: "X" }), "validation", "handle");
    await expectStudio(becomeCreator(u.id, { handle: "A B", displayName: "X" }), "validation", "handle");
    const c = await becomeCreator(u.id, { handle: "alice-ia", displayName: "Alice" });
    expect(c.handle).toBe("alice-ia");
    expect((await db.userRole.findMany({ where: { userId: u.id } })).map((r) => r.role).sort()).toEqual(["CREATOR", "DEVELOPER", "USER"]);
    await expectStudio(becomeCreator((await makeUser()).id, { handle: "alice-ia", displayName: "Bobby" }), "handle_taken");
  });

  it("parcours de publication complet : produit → connecteur → version → offre → validation admin", async () => {
    const u = { id: (await walletLogin()).userId };
    await becomeCreator(u.id, { handle: "bob-ia", displayName: "Bob" });
    const product = await createProduct(u.id, productInput);
    expect(product.slug).toBe("redacteur-pro");
    await expectStudio(submitForReview(u.id, product.id), "not_ready", "version");

    const conn = await createConnector(u.id, { name: "Mon OpenAI", kind: "OPENAI_COMPATIBLE", baseUrl: "https://api.openai.com/v1", model: "gpt-x", secret: "sk-tres-secret-1234" });
    expect(conn).not.toHaveProperty("secretEncrypted");
    expect(conn.secretHint).toBe("sk-…1234");
    const raw = await db.connector.findUniqueOrThrow({ where: { id: conn.id } });
    expect(raw.secretEncrypted).not.toContain("tres-secret");

    await createVersion(u.id, product.id, { version: "1.0", connectorId: conn.id, config: { systemPrompt: "Tu rédiges." } });
    await expectStudio(submitForReview(u.id, product.id), "not_ready", "plans");
    await expectStudio(upsertPlan(u.id, product.id, null, { name: "Illimité", kind: "SUBSCRIPTION", currency: "USDC", price: "19.99", interval: "MONTH" }), "validation", "requestQuota");
    const plan = await upsertPlan(u.id, product.id, null, { name: "Pro", kind: "SUBSCRIPTION", currency: "USDC", price: "19.99", interval: "MONTH", requestQuota: 500, trialDays: 7 });
    expect(plan.priceAmount).toBe(19_990_000n); // 19,99 USDC (6 décimales)

    const submitted = await submitForReview(u.id, product.id);
    expect(submitted.status).toBe("PENDING_REVIEW");
    expect((await searchProducts({ sort: "popular", page: 1, q: "rédacteur" })).total).toBe(0);

    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    await moderateProduct(admin.id, product.id, "approve");
    const found = await searchProducts({ sort: "popular", page: 1, q: "rédac" });
    expect(found.items.map((p) => p.slug)).toEqual(["redacteur-pro"]);
    expect((await searchProducts({ sort: "popular", page: 1, model: "USAGE" })).total).toBe(0);
  });

  it("une offre déjà vendue ne change plus de prix", async () => {
    const { user, creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await upsertPlan(user.id, product.id, null, { name: "Unique", kind: "ONE_TIME", currency: "USDC", price: "10", requestQuota: 100 });
    const o = await createOrder((await makeUser()).id, { planId: plan.id, provider: "SOLANA" });
    await fulfillOrder(o.id, { providerRef: "pi_sold" });
    await expectStudio(upsertPlan(user.id, product.id, plan.id, { name: "Unique", kind: "ONE_TIME", currency: "USDC", price: "12", requestQuota: 100 }), "plan_has_customers");
    const renamed = await upsertPlan(user.id, product.id, plan.id, { name: "Licence", kind: "ONE_TIME", currency: "USDC", price: "10", requestQuota: 100 });
    expect(renamed.name).toBe("Licence");
  });

  it("refuse une adresse de wallet invalide et la publication sans wallet de réception", async () => {
    const { user, creator } = await makeCreator({ wallet: false });
    await expectStudio(updateCreatorProfile(user.id, { payoutWallet: "pas-une-adresse" }), "validation", "payoutWallet");
    const { product } = await makeProduct(creator.id, { status: "DRAFT" });
    await upsertPlan(user.id, product.id, null, { name: "USDC", kind: "ONE_TIME", currency: "USDC", price: "5", requestQuota: 10 });
    await expectStudio(submitForReview(user.id, product.id), "not_ready", "payoutWallet");
    // Le wallet de réception doit être lié au compte (preuve par signature) : une adresse quelconque est refusée.
    const payout = Keypair.generate().publicKey.toBase58();
    await expectStudio(updateCreatorProfile(user.id, { payoutWallet: payout }), "validation", "payoutWallet");
    await db.walletLink.create({ data: { userId: user.id, address: payout, verifiedAt: new Date() } });
    await updateCreatorProfile(user.id, { payoutWallet: payout });
    expect((await submitForReview(user.id, product.id)).status).toBe("PENDING_REVIEW");
  });

  it("codes promo : pourcentage OU montant, code unique par boutique", async () => {
    const { user } = await makeCreator();
    await expectStudio(upsertDiscount(user.id, null, { code: "X1Y", percent: 10, amountOff: "5", currency: "USDC" }), "validation", "percent");
    const d = await upsertDiscount(user.id, null, { code: "noel", percent: 25 });
    expect(d.code).toBe("NOEL");
    expect(d.percentBps).toBe(2500);
    await expectStudio(upsertDiscount(user.id, null, { code: "NOEL", percent: 10 }), "validation", "code");
  });

  it("domaine personnalisé vérifié par enregistrement DNS TXT", async () => {
    const { user } = await makeCreator();
    const c = await setCustomDomain(user.id, "boutique.exemple.com");
    await expectStudio(verifyCustomDomain(user.id, async () => [["autre"]]), "dns_record_not_found");
    const ok = await verifyCustomDomain(user.id, async (name) => (name === "_aimarket.boutique.exemple.com" ? [[`aimarket-verification=${c.customDomainToken}`]] : []));
    expect(ok.customDomainVerifiedAt).not.toBeNull();
  });

  it("ventes en crypto : la part créateur est réglée on-chain, rien n'est à retirer", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { priceAmount: 5_000_000n });
    const o = await createOrder((await makeUser()).id, { planId: plan.id, provider: "SOLANA" });
    await fulfillOrder(o.id, { providerRef: "sig_pay" });
    expect((await balancesFor("creator", creator.id))[0]!.balance).toBe(0n);
    expect((await trialBalance()).every((r) => r.balanced)).toBe(true);
  });

  it("retraits d'un solde positif (ajustement) : vers le wallet Solana, jamais au-delà du disponible", async () => {
    const { user, creator } = await makeCreator();
    await post(db, {
      idempotencyKey: `adj:${creator.id}`, kind: "ADJUSTMENT", description: "Geste commercial",
      lines: [
        { account: accounts.platformCommission("USDC"), direction: "DEBIT", amount: 45_000_000n },
        { account: accounts.creatorPayable(creator.id, "USDC"), direction: "CREDIT", amount: 45_000_000n },
      ],
    });
    await expectStudio(requestPayout(user.id, { currency: "USDC", amount: "5" }), "validation", "amount");
    const req = await requestPayout(user.id, { currency: "USDC", amount: "40" });
    expect(req.method).toBe("SOLANA");
    expect(req.destination).toBe(creator.payoutWallet);
    await expectStudio(requestPayout(user.id, { currency: "USDC", amount: "10" }), "validation", "amount");

    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    await expect(processPayout(admin.id, req.id, "pay")).rejects.toMatchObject({ code: "reference_required" });
    await processPayout(admin.id, req.id, "pay", "5sigVersementTreso");
    expect((await balancesFor("creator", creator.id))[0]!.balance).toBe(5_000_000n);
    await expect(processPayout(admin.id, req.id, "pay", "5sigVersementTreso")).rejects.toMatchObject({ code: "payout_already_processed" });
    expect((await trialBalance()).every((r) => r.balanced)).toBe(true);
  });

  it("statistiques créateur calculées depuis les vraies ventes", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { kind: "SUBSCRIPTION", interval: "MONTH", priceAmount: 12_000_000n });
    for (let i = 0; i < 3; i++) {
      const o = await createOrder((await makeUser()).id, { planId: plan.id, provider: "SOLANA" });
      await fulfillOrder(o.id, { providerRef: `sig_an_${i}` });
    }
    const stats = await creatorAnalytics(creator.id, { from: new Date(Date.now() - 7 * 86_400_000), to: new Date(Date.now() + 86_400_000) });
    expect(stats.salesCount).toBe(3);
    expect(stats.newCustomers).toBe(3);
    expect(stats.activeSubscribers).toBe(3);
    expect(stats.mrr).toEqual([{ currency: "USDC", mrr: 36_000_000n, arr: 432_000_000n }]);
    const usdc = stats.revenue.find((r) => r.currency === "USDC")!;
    expect(usdc.gross).toBe(36_000_000n);
    expect(usdc.fees).toBe(0n);
    expect(usdc.net).toBe(32_400_000n);
    expect(usdc.commissions).toBe(3_600_000n);
    expect(stats.series.reduce((n, d) => n + d.sales, 0)).toBe(3);
  });
});

describe("catalogue : avis et favoris", () => {
  it("seuls les clients publient un avis (vérifié), la note moyenne suit", async () => {
    const { creator, user: owner } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const stranger = await makeUser();
    await expect(upsertReview(stranger.id, product.id, { rating: 5, body: "Excellent produit !" })).rejects.toThrow("not_a_customer");
    await expect(upsertReview(owner.id, product.id, { rating: 5, body: "Mon propre produit" })).rejects.toThrow("own_product");
    const plan = await makePlan(product.id, { kind: "FREE", priceAmount: 0n, requestQuota: 5 });
    await createOrder(stranger.id, { planId: plan.id, provider: "FREE" });
    await upsertReview(stranger.id, product.id, { rating: 4, body: "Très utile au quotidien" });
    await upsertReview(stranger.id, product.id, { rating: 2, body: "Moins bien après usage" });
    const p = await db.product.findUniqueOrThrow({ where: { id: product.id } });
    expect([p.ratingSum, p.ratingCount]).toEqual([2, 1]);
    expect(await toggleFavorite(stranger.id, product.id)).toBe(true);
    expect(await toggleFavorite(stranger.id, product.id)).toBe(false);
  });
});

describe("administration", () => {
  it("suspendre un compte ferme ses sessions ; un super admin ne peut pas être suspendu", async () => {
    const admin = await makeUser({ roles: ["ADMIN"] });
    const r = await walletLogin();
    await setUserStatus(admin.id, r.userId, "SUSPENDED", "fraude");
    expect(await validateSessionToken(r.session.token)).toBeNull();
    const root = await makeUser({ roles: ["SUPER_ADMIN"] });
    await expect(setUserStatus(admin.id, root.id, "SUSPENDED")).rejects.toMatchObject({ code: "cannot_suspend_super_admin" });
  });

  it("signalement et litige résolu par remboursement", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id);
    const buyer = await makeUser();
    const report = await createReport(buyer.id, { targetType: "PRODUCT", targetId: product.id, reason: "misleading" });
    expect(report.status).toBe("OPEN");
    const o = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" });
    await fulfillOrder(o.id, { providerRef: "pi_disp" });
    const d = await openDispute(buyer.id, o.id, "Le service ne fonctionne pas du tout.");
    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    // Solana : le remboursement exige la signature de la transaction de retour.
    await expect(resolveDispute(admin.id, d.id, "refund", "accordé")).rejects.toMatchObject({ code: "solana_refund_requires_signature" });
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("PAID");
    await resolveDispute(admin.id, d.id, "refund", "accordé", "5sigRemboursement");
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("REFUNDED");
    expect((await trialBalance()).every((r) => r.balanced)).toBe(true);
  });
});

describe("compte : RGPD", () => {
  it("export sans secrets, puis suppression confirmée par une phrase, avec anonymisation", async () => {
    const s = await walletLogin();
    await setEmail(s.userId, "rgpd@example.com");
    const json = await exportUserData(s.userId);
    expect(json).toContain("rgpd@example.com");
    expect(json).toContain(s.wallet.address);
    await expect(deleteAccount(s.userId, "oui")).rejects.toMatchObject({ code: "confirmation_invalid" });
    await deleteAccount(s.userId, "SUPPRIMER");
    const u = await db.user.findUniqueOrThrow({ where: { id: s.userId } });
    expect(u.status).toBe("DELETED");
    expect(u.email).toBeNull();
    expect(await db.walletLink.count({ where: { userId: s.userId } })).toBe(0);
    expect(await validateSessionToken(s.session.token)).toBeNull();
    // Le wallet n'est plus lié : une nouvelle connexion crée un compte neuf, sans les données supprimées.
    const again = await walletLogin(s.wallet);
    expect(again.created).toBe(true);
    expect(again.userId).not.toBe(s.userId);
  });
});
