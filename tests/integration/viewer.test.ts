import { describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { createOrder, fulfillOrder } from "@/server/billing/orders";
import { toggleFavorite, upsertReview } from "@/server/catalog/catalog";
import { favoritesOf, productForViewer, purchasesOf } from "@/server/catalog/viewer";
import { makeCreator, makePlan, makeProduct, makeUser } from "./factory";

describe("ce que l'acheteur voit dans l'app", () => {
  it("favori, achat, avis et historique des achats", async () => {
    const { user: creatorUser, creator } = await makeCreator();
    const { product } = await makeProduct(creator.id);
    await db.product.update({ where: { id: product.id }, data: { delivery: "LOCAL" } });
    const plan = await makePlan(product.id, { priceAmount: 5_000n });
    const buyer = await makeUser();

    let v = await productForViewer(buyer.id, product.slug);
    expect(v).toMatchObject({ favorite: false, owned: false, canReview: false, owner: false, review: null });
    expect((await productForViewer(creatorUser.id, product.slug))!.owner).toBe(true);

    await toggleFavorite(buyer.id, product.id);
    expect((await favoritesOf(buyer.id)).map((p) => p.id)).toEqual([product.id]);
    expect((await productForViewer(buyer.id, product.slug))!.favorite).toBe(true);

    await expect(upsertReview(buyer.id, product.id, { rating: 5, body: "Très bien, rapide et précis." })).rejects.toThrow("not_a_customer");
    const order = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" });
    await fulfillOrder(order.id, { providerRef: "sig_viewer" });
    v = await productForViewer(buyer.id, product.slug);
    expect(v).toMatchObject({ owned: true, canReview: true });

    await upsertReview(buyer.id, product.id, { rating: 4, body: "Très bien, rapide et précis." });
    expect((await productForViewer(buyer.id, product.slug))!.review).toMatchObject({ rating: 4 });

    const purchases = await purchasesOf(buyer.id);
    expect(purchases).toHaveLength(1);
    expect(purchases[0]).toMatchObject({ status: "PAID", total: "5000", product: { slug: product.slug } });
    expect(purchases[0]!.invoice?.number).toBeTruthy();
    expect(await purchasesOf(creatorUser.id)).toHaveLength(0);
  });
});
