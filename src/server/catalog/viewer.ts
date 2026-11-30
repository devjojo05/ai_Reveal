import { db } from "../db";
import { isFounderCreator, productCardSelect, recommendationsFor, verificationOf } from "./catalog";

export async function productForViewer(userId: string, slug: string) {
  const product = await db.product.findUnique({ where: { slug }, select: { id: true, creator: { select: { userId: true } } } });
  if (!product) return null;
  const [favorite, entitlements, review] = await Promise.all([
    db.favorite.findUnique({ where: { userId_productId: { userId, productId: product.id } } }),
    db.entitlement.findMany({ where: { userId, productId: product.id }, select: { revokedAt: true, endsAt: true } }),
    db.review.findUnique({ where: { productId_userId: { productId: product.id, userId } }, select: { rating: true, title: true, body: true, updatedAt: true } }),
  ]);
  const now = new Date();
  const owner = product.creator.userId === userId;
  const active = entitlements.some((e) => !e.revokedAt && (!e.endsAt || e.endsAt > now));
  return {
    favorite: Boolean(favorite),
    owner,
    owned: owner || active,
    canReview: !owner && entitlements.length > 0,
    review,
  };
}

const card = <T extends { creator: { user: { _count: { programApplications: number } } }; activeVersion: { manualVerifiedAt: Date | null } | null }>(p: T) => ({
  ...p,
  creator: { ...p.creator, founder: isFounderCreator(p.creator) },
  verification: verificationOf(p.activeVersion),
});

export async function favoritesOf(userId: string) {
  const rows = await db.favorite.findMany({
    where: { userId, product: { status: "PUBLISHED", delivery: "LOCAL" } },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: { product: { select: productCardSelect } },
  });
  return rows.map((r) => card(r.product));
}

export async function recommendedFor(userId: string) {
  const rows = await recommendationsFor(userId, 12);
  return rows.map(card).filter((p) => p.delivery === "LOCAL").slice(0, 6);
}

export async function purchasesOf(userId: string) {
  const orders = await db.order.findMany({
    where: { buyerId: userId, OR: [{ status: { in: ["PAID", "REFUNDED"] } }, { status: "PENDING", createdAt: { gt: new Date(Date.now() - 86_400_000) } }] },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      status: true,
      total: true,
      discount: true,
      currency: true,
      createdAt: true,
      paidAt: true,
      refundedAt: true,
      providerRef: true,
      product: { select: { name: true, slug: true } },
      plan: { select: { name: true, kind: true } },
      invoice: { select: { id: true, number: true } },
    },
  });
  return orders.map((o) => ({ ...o, total: o.total.toString(), discount: o.discount.toString() }));
}
