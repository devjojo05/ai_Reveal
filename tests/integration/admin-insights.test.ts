import { describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { moderateProduct } from "@/server/admin/admin";
import { productDetail, search, todo, verificationQueue } from "@/server/admin/insights";
import { setManualVerification } from "@/server/packages/review";
import { listDiscounts, upsertDiscount } from "@/server/studio/studio";
import { createOrder } from "@/server/billing/orders";
import { makePlan } from "./factory";
import { makeCreator, makeProduct, makeUser } from "./factory";

describe("administration : suivi et diagnostic", () => {
  it("diagnostique un produit sans version, le retrouve par la recherche et le compte dans « à traiter »", async () => {
    const { creator } = await makeCreator();
    const p = await db.product.create({ data: { creatorId: creator.id, slug: "sans-version", name: "Sans version", tagline: "test", description: "test", type: "LLM", delivery: "LOCAL", createdAt: new Date(Date.now() - 2 * 3_600_000) } });
    const d = await productDetail(p.id);
    expect(d!.diagnosis.tone).toBe("problem");
    expect(d!.diagnosis.fr).toMatch(/Aucune version/);
    expect((await search("Sans vers")).products.map((x) => x.id)).toContain(p.id);
    expect((await todo()).stuck).toBe(1);
  });

  it("remet en ligne un produit suspendu", async () => {
    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    const { creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    await moderateProduct(admin.id, product.id, "suspend", "erreur");
    expect((await productDetail(product.id))!.diagnosis.fr).toMatch(/Remettre en ligne/);
    const back = await moderateProduct(admin.id, product.id, "reinstate");
    expect(back.status).toBe("PUBLISHED");
    await expect(moderateProduct(admin.id, product.id, "reinstate")).rejects.toThrow();
  });

  it("file de vérification manuelle : l'IA publiée attend la coche bleue, puis passe dans « vérifiées »", async () => {
    const admin = await makeUser({ roles: ["SUPER_ADMIN"] });
    const { creator } = await makeCreator();
    const { product, version } = await makeProduct(creator.id);
    expect((await todo()).toVerify).toBe(1);
    expect((await verificationQueue()).pending.map((p) => p.id)).toEqual([product.id]);
    await setManualVerification(admin.id, version.id, true);
    const q = await verificationQueue();
    expect(q.pending).toHaveLength(0);
    expect(q.verified.map((p) => p.id)).toEqual([product.id]);
    expect((await todo()).toVerify).toBe(0);
    await setManualVerification(admin.id, version.id, false);
    expect((await todo()).toVerify).toBe(1);
  });

  it("codes promo du créateur : liste, désactivation, et refus à l'achat quand le code est désactivé", async () => {
    const { user, creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { priceAmount: 10_000_000n });
    const created = await upsertDiscount(user.id, null, { code: "bienvenue", productId: product.id, percent: 20, maxRedemptions: 5 });
    const list = await listDiscounts(user.id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ code: "BIENVENUE", percent: 20, productName: "Produit test", maxRedemptions: 5, redemptions: 0, active: true });
    const buyer = await makeUser();
    const order = await createOrder(buyer.id, { planId: plan.id, discountCode: "BIENVENUE", provider: "SOLANA" });
    expect(order.discount).toBe(2_000_000n);
    await upsertDiscount(user.id, created.id, { code: "BIENVENUE", productId: product.id, percent: 20, maxRedemptions: 5, active: false });
    expect((await listDiscounts(user.id))[0]!.active).toBe(false);
    await expect(createOrder(buyer.id, { planId: plan.id, discountCode: "BIENVENUE", provider: "SOLANA" })).rejects.toThrow("discount_invalid");
    const other = await makeUser();
    await expect(listDiscounts(other.id)).rejects.toThrow("not_a_creator");
  });
});
