import { describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { moderateProduct } from "@/server/admin/admin";
import { productDetail, search, todo } from "@/server/admin/insights";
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
});
