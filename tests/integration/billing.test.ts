import { describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { BillingError, createOrder, fulfillOrder } from "@/server/billing/orders";
import { refundOrder } from "@/server/billing/refunds";
import { reserveUnits, releaseUnits, usableEntitlements } from "@/server/billing/entitlements";
import { cancelSubscription, expireSubscriptions, startTrial } from "@/server/billing/subscriptions";
import { balancesFor, post, trialBalance, accounts, LedgerImbalanceError } from "@/server/billing/ledger";
import { releaseCommissions } from "@/server/affiliate/affiliate";
import { setSetting } from "@/server/settings";
import { makeCreator, makePlan, makeProduct, makeUser } from "./factory";

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e) => e instanceof BillingError && e.code === code);
}

async function ledgerIsBalanced() {
  const tb = await trialBalance();
  expect(tb.every((r) => r.balanced)).toBe(true);
}

describe("registre en partie double", () => {
  it("refuse une écriture déséquilibrée", async () => {
    await expect(
      post(db, {
        idempotencyKey: "bad", kind: "ADJUSTMENT", description: "x",
        lines: [{ account: accounts.platformCommission("USDC"), direction: "CREDIT", amount: 10n }],
      }),
    ).rejects.toBeInstanceOf(LedgerImbalanceError);
  });

  it("n'écrit jamais deux fois la même clé d'idempotence", async () => {
    const lines = [
      { account: accounts.clearing("solana", "USDC"), direction: "DEBIT" as const, amount: 100n },
      { account: accounts.platformCommission("USDC"), direction: "CREDIT" as const, amount: 100n },
    ];
    expect(await post(db, { idempotencyKey: "k1", kind: "ADJUSTMENT", description: "x", lines })).toBe(true);
    expect(await post(db, { idempotencyKey: "k1", kind: "ADJUSTMENT", description: "x", lines })).toBe(false);
    const acc = await db.ledgerAccount.findUniqueOrThrow({ where: { code: "platform:commission:USDC" } });
    expect(acc.balance).toBe(100n);
  });
});

describe("achat unique", () => {
  it("encaisse, répartit 90/10, donne l'accès, émet une facture — une seule fois même si confirmé deux fois", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { priceAmount: 2000n, requestQuota: 50 });
    const buyer = await makeUser();

    const order = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" });
    expect(order.status).toBe("PENDING");
    expect(order.total).toBe(2000n);
    expect(await usableEntitlements(buyer.id, product.id)).toHaveLength(0);

    const payment = { providerRef: "sig_test_1" };
    const [a, b] = await Promise.all([fulfillOrder(order.id, payment), fulfillOrder(order.id, payment)]);
    expect([a.alreadyFulfilled, b.alreadyFulfilled].sort()).toEqual([false, true]);

    // Paiement on-chain : la part créateur (90 %) est versée directement sur son wallet,
    // le registre la constate puis la solde aussitôt → rien ne reste dû au créateur.
    const [bal] = await balancesFor("creator", creator.id);
    expect(bal!.balance).toBe(0n);
    expect((await db.ledgerAccount.findUniqueOrThrow({ where: { code: "platform:commission:USDC" } })).balance).toBe(200n);
    const sale = await db.ledgerTransaction.findUniqueOrThrow({ where: { idempotencyKey: `sale:${order.id}` }, include: { entries: { include: { account: true } } } });
    expect(sale.entries.find((e) => e.account.code === `creator:${creator.id}:payable:USDC`)!.amount).toBe(1800n);
    expect(await db.ledgerTransaction.count({ where: { orderId: order.id } })).toBe(2); // vente + règlement on-chain
    expect(await db.invoice.count({ where: { orderId: order.id } })).toBe(1);
    const ents = await usableEntitlements(buyer.id, product.id);
    expect(ents).toHaveLength(1);
    expect(ents[0]!.quotaLimit).toBe(50);
    expect((await db.product.findUniqueOrThrow({ where: { id: product.id } })).salesCount).toBe(1);
    await ledgerIsBalanced();
  });

  it("utilise la commission en vigueur au moment de la commande", async () => {
    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { priceAmount: 10_000n });
    const buyer = await makeUser();
    await setSetting("commission.standard_bps", 1500, admin.id);
    const order = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" });
    await setSetting("commission.standard_bps", 500, admin.id);
    await fulfillOrder(order.id, { providerRef: "sig_x" });
    expect((await db.ledgerAccount.findUniqueOrThrow({ where: { code: "platform:commission:USDC" } })).balance).toBe(1500n);
  });

  it("numérote les factures sans trou", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id);
    const orders = [];
    for (let i = 0; i < 3; i++) orders.push(await createOrder((await makeUser()).id, { planId: plan.id, provider: "SOLANA" }));
    await Promise.all(orders.map((o, i) => fulfillOrder(o.id, { providerRef: `pi_${i}` })));
    const numbers = (await db.invoice.findMany({ orderBy: { number: "asc" } })).map((i) => Number(i.number.slice(-6)));
    expect(numbers).toEqual([1, 2, 3]);
  });

  it("refuse un produit non publié, une devise incompatible, un plan gratuit déjà obtenu", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id, { status: "DRAFT" });
    const plan = await makePlan(product.id);
    const buyer = await makeUser();
    await expectCode(createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" }), "product_unavailable");

    const { product: p2 } = await makeProduct(creator.id);
    const eur = await makePlan(p2.id, { currency: "EUR" });
    await expectCode(createOrder(buyer.id, { planId: eur.id, provider: "SOLANA" }), "currency_not_supported_by_provider");
    await expectCode(createOrder(buyer.id, { planId: eur.id, provider: "STRIPE" }), "payment_method_unavailable");
    const free = await makePlan(p2.id, { kind: "FREE", priceAmount: 0n, requestQuota: 10 });
    const o = await createOrder(buyer.id, { planId: free.id, provider: "FREE" });
    expect(o.status).toBe("PAID");
    await expectCode(createOrder(buyer.id, { planId: free.id, provider: "FREE" }), "already_owned");
  });
});

describe("codes de réduction", () => {
  it("applique un code, respecte le nombre maximal d'utilisations", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { priceAmount: 5000n });
    await db.discountCode.create({ data: { creatorId: creator.id, code: "BIENVENUE", percentBps: 2000, maxRedemptions: 1 } });
    const o1 = await createOrder((await makeUser()).id, { planId: plan.id, provider: "SOLANA", discountCode: "bienvenue" });
    expect(o1.total).toBe(4000n);
    await fulfillOrder(o1.id, { providerRef: "pi_d1" });
    await expectCode(createOrder((await makeUser()).id, { planId: plan.id, provider: "SOLANA", discountCode: "BIENVENUE" }), "discount_invalid");
  });

  it("une réduction de 100 % donne l'accès sans paiement", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id);
    await db.discountCode.create({ data: { creatorId: creator.id, code: "OFFERT", percentBps: 10_000 } });
    const buyer = await makeUser();
    const o = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA", discountCode: "OFFERT" });
    expect(o.provider).toBe("FREE");
    expect(o.status).toBe("PAID");
    expect(await usableEntitlements(buyer.id, product.id)).toHaveLength(1);
  });
});

describe("quotas et crédits", () => {
  it("ne dépasse jamais le quota, même avec des requêtes simultanées", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { requestQuota: 5 });
    const buyer = await makeUser();
    const o = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" });
    await fulfillOrder(o.id, { providerRef: "pi_q" });
    const results = await Promise.all(Array.from({ length: 12 }, () => reserveUnits(buyer.id, product.id)));
    expect(results.filter(Boolean)).toHaveLength(5);
    await releaseUnits(results.find(Boolean)!);
    expect(await reserveUnits(buyer.id, product.id)).not.toBeNull();
  });

  it("paiement à l'usage : achète des crédits, les consomme, les cumule", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { kind: "USAGE", priceAmount: 2n, minQuantity: 100, requestQuota: null });
    const buyer = await makeUser();
    await expectCode(createOrder(buyer.id, { planId: plan.id, provider: "SOLANA", quantity: 50 }), "quantity_below_minimum");
    const o = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA", quantity: 150 });
    expect(o.total).toBe(300n);
    await fulfillOrder(o.id, { providerRef: "pi_u1" });
    const o2 = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA", quantity: 100 });
    await fulfillOrder(o2.id, { providerRef: "pi_u2" });
    const [ent] = await usableEntitlements(buyer.id, product.id);
    expect(ent!.credits).toBe(250n);
    const r = await reserveUnits(buyer.id, product.id, 3);
    expect(r?.mode).toBe("credits");
    expect((await db.entitlement.findUniqueOrThrow({ where: { id: ent!.id } })).credits).toBe(247n);
  });

  it("réinitialise le quota mensuel à la nouvelle période", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { kind: "FREE", priceAmount: 0n, requestQuota: 2 });
    const buyer = await makeUser();
    await createOrder(buyer.id, { planId: plan.id, provider: "FREE" });
    await reserveUnits(buyer.id, product.id);
    await reserveUnits(buyer.id, product.id);
    expect(await reserveUnits(buyer.id, product.id)).toBeNull();
    await db.entitlement.updateMany({ where: { userId: buyer.id }, data: { periodEnd: new Date(Date.now() - 1000) } });
    expect(await reserveUnits(buyer.id, product.id)).not.toBeNull();
  });
});

describe("abonnements", () => {
  it("prolonge la période à chaque renouvellement prépayé (Solana)", async () => {
    const { creator } = await makeCreator({ wallet: true });
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { kind: "SUBSCRIPTION", interval: "MONTH", currency: "USDC", priceAmount: 9_990_000n, requestQuota: 1000 });
    const buyer = await makeUser();
    const o = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" });
    await fulfillOrder(o.id, { providerRef: "sig1" });
    const sub = await db.subscription.findFirstOrThrow({ where: { userId: buyer.id } });
    const firstEnd = sub.currentPeriodEnd;
    const renew = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA", renewSubscriptionId: sub.id });
    await fulfillOrder(renew.id, { providerRef: "sig2" });
    const after = await db.subscription.findUniqueOrThrow({ where: { id: sub.id } });
    expect(after.currentPeriodEnd.getTime()).toBeGreaterThan(firstEnd.getTime() + 27 * 86_400_000);
    // Solana : la part créateur est réglée on-chain, rien ne reste dû au créateur.
    expect((await balancesFor("creator", creator.id))[0]?.balance ?? 0n).toBe(0n);
    await ledgerIsBalanced();
  });

  it("essai gratuit unique, puis expiration", async () => {
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { kind: "SUBSCRIPTION", interval: "MONTH", trialDays: 7, requestQuota: 20 });
    const buyer = await makeUser();
    await startTrial(buyer.id, plan.id);
    expect(await usableEntitlements(buyer.id, product.id)).toHaveLength(1);
    await expectCode(startTrial(buyer.id, plan.id), "trial_already_used");
    await db.subscription.updateMany({ where: { userId: buyer.id }, data: { currentPeriodEnd: new Date(Date.now() - 1000) } });
    await db.entitlement.updateMany({ where: { userId: buyer.id }, data: { endsAt: new Date(Date.now() - 1000) } });
    expect(await expireSubscriptions()).toBe(1);
    expect(await usableEntitlements(buyer.id, product.id)).toHaveLength(0);
  });

  it("annulation : l'accès reste jusqu'à la fin de la période payée", async () => {
    const { creator } = await makeCreator({ wallet: true });
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { kind: "SUBSCRIPTION", interval: "YEAR", currency: "USDC", priceAmount: 1_000_000n });
    const buyer = await makeUser();
    const o = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" });
    await fulfillOrder(o.id, { providerRef: "sig-y" });
    const sub = await db.subscription.findFirstOrThrow({ where: { userId: buyer.id } });
    await cancelSubscription(buyer.id, sub.id);
    expect((await db.subscription.findUniqueOrThrow({ where: { id: sub.id } })).cancelAtPeriodEnd).toBe(true);
    expect(await usableEntitlements(buyer.id, product.id)).toHaveLength(1);
  });
});

describe("remboursements et affiliation", () => {
  it("rembourse : accès retiré, registre contre-passé, commission d'affiliation annulée", async () => {
    const referrer = await makeUser();
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { priceAmount: 10_000n });
    const buyer = await makeUser();
    await db.referral.create({ data: { referrerId: referrer.id, referredUserId: buyer.id } });

    const o = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" });
    expect(o.referrerId).toBe(referrer.id);
    await fulfillOrder(o.id, { providerRef: "pi_ref" });
    const com = await db.affiliateCommission.findFirstOrThrow({ where: { orderId: o.id } });
    expect(com.amount).toBe(200n); // 2 % pris sur la commission de 10 %
    expect((await db.ledgerAccount.findUniqueOrThrow({ where: { code: "platform:commission:USDC" } })).balance).toBe(800n);
    expect((await db.ledgerAccount.findUniqueOrThrow({ where: { code: `affiliate:${referrer.id}:payable:USDC` } })).balance).toBe(200n);

    await refundOrder(o.id, buyer.id, { reason: "test", skipProvider: true });
    expect(await usableEntitlements(buyer.id, product.id)).toHaveLength(0);
    expect((await db.ledgerAccount.findUniqueOrThrow({ where: { code: "platform:commission:USDC" } })).balance).toBe(0n);
    expect((await db.affiliateCommission.findUniqueOrThrow({ where: { id: com.id } })).status).toBe("REVERSED");
    expect((await refundOrder(o.id, buyer.id, { reason: "again", skipProvider: true })).status).toBe("REFUNDED");
    await ledgerIsBalanced();
  });

  it("libère les commissions après la fenêtre de remboursement uniquement", async () => {
    const referrer = await makeUser();
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { priceAmount: 10_000n });
    const buyer = await makeUser();
    await db.referral.create({ data: { referrerId: referrer.id, referredUserId: buyer.id } });
    const o = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" });
    await fulfillOrder(o.id, { providerRef: "pi_rel" });
    expect(await releaseCommissions()).toBe(0);
    expect(await releaseCommissions(new Date(Date.now() + 31 * 86_400_000))).toBe(1);
  });

  it("refuse le parrainage du vendeur par lui-même", async () => {
    const { user, creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id);
    const buyer = await makeUser();
    await db.referral.create({ data: { referrerId: user.id, referredUserId: buyer.id } });
    const o = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" });
    expect(o.referrerId).toBeNull();
  });
});
