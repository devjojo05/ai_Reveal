import { Prisma, type ProductType } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";

export const PRODUCT_TYPES = [
  "AGENT", "CHATBOT", "LLM", "IMAGE", "VIDEO", "AUDIO", "VOICE", "CODE",
  "PRODUCTIVITY", "AUTOMATION", "API", "CUSTOM_MODEL", "ASSISTANT", "WORKFLOW",
] as const satisfies readonly ProductType[];

export const SORTS = ["popular", "sales", "newest", "trending", "rating", "price_asc", "price_desc"] as const;

export const searchSchema = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.string().max(60).optional(),
  type: z.enum(PRODUCT_TYPES).optional(),
  model: z.enum(["SUBSCRIPTION", "ONE_TIME", "USAGE", "FREE"]).optional(),
  maxPrice: z.coerce.number().int().min(0).max(1_000_000_00).optional(),
  currency: z.string().max(5).optional(),
  sort: z.enum(SORTS).default("popular"),
  page: z.coerce.number().int().min(1).max(500).default(1),
  creatorId: z.string().optional(),
  /** LOCAL : IA exécutées sur le PC de l'acheteur (catalogue de l'app de bureau). */
  delivery: z.enum(["REMOTE", "LOCAL"]).optional(),
});
export type SearchParams = z.infer<typeof searchSchema>;

const PAGE_SIZE = 24;

export const productCardSelect = {
  id: true, slug: true, name: true, tagline: true, logoUrl: true, type: true, isDemo: true, delivery: true,
  activeVersion: { select: { version: true, manualVerifiedAt: true, package: { select: { status: true, runtime: true, metadata: true } } } },
  salesCount: true, usersCount: true, ratingSum: true, ratingCount: true, favoriteCount: true, publishedAt: true, featuredUntil: true,
  creator: { select: { handle: true, displayName: true, verified: true, isDemo: true } },
  category: { select: { slug: true, nameFr: true, nameEn: true } },
  plans: {
    where: { active: true },
    select: { kind: true, priceAmount: true, currency: true, interval: true, unitName: true, trialDays: true },
    orderBy: { priceAmount: "asc" },
  },
} satisfies Prisma.ProductSelect;

export type ProductCard = Prisma.ProductGetPayload<{ select: typeof productCardSelect }>;

/**
 * Recherche du catalogue : plein texte PostgreSQL (multilingue, tolérant aux
 * préfixes) + filtres + tris. Seuls les produits publiés sont visibles.
 */
export async function searchProducts(params: SearchParams) {
  const where: Prisma.ProductWhereInput = { status: "PUBLISHED" };
  if (params.creatorId) where.creatorId = params.creatorId;
  if (params.delivery) where.delivery = params.delivery;
  if (params.category) where.category = { slug: params.category };
  if (params.type) where.type = params.type;
  if (params.model || params.maxPrice != null) {
    where.plans = {
      some: {
        active: true,
        ...(params.model ? { kind: params.model } : {}),
        ...(params.maxPrice != null ? { priceAmount: { lte: BigInt(params.maxPrice) }, ...(params.currency ? { currency: params.currency } : {}) } : {}),
      },
    };
  }

  if (params.q) {
    const terms = params.q.split(/\s+/).filter(Boolean).map((t) => t.replace(/[^\p{L}\p{N}-]/gu, "")).filter(Boolean);
    if (terms.length) {
      const tsquery = terms.map((t) => `${t}:*`).join(" & ");
      const like = `%${params.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      const ids = await db.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Product"
        WHERE status = 'PUBLISHED' AND (
          to_tsvector('simple', coalesce(name,'') || ' ' || coalesce(tagline,'') || ' ' || coalesce(description,''))
            @@ to_tsquery('simple', ${tsquery})
          OR name ILIKE ${like} OR ${params.q.toLowerCase()} = ANY(tags)
        )
        LIMIT 1000`;
      where.id = { in: ids.map((r) => r.id) };
    }
  }

  const orderBy = ({
    popular: [{ usersCount: "desc" }, { favoriteCount: "desc" }],
    sales: [{ salesCount: "desc" }],
    newest: [{ publishedAt: "desc" }],
    trending: [{ viewCount: "desc" }, { publishedAt: "desc" }],
    rating: [{ ratingCount: "desc" }],
    price_asc: [{ publishedAt: "desc" }],
    price_desc: [{ publishedAt: "desc" }],
  } satisfies Record<(typeof SORTS)[number], Prisma.ProductOrderByWithRelationInput[]>)[params.sort] as Prisma.ProductOrderByWithRelationInput[];

  const [total, rows] = await Promise.all([
    db.product.count({ where }),
    db.product.findMany({
      where,
      select: productCardSelect,
      orderBy: [{ featuredUntil: { sort: "desc", nulls: "last" } }, ...orderBy, { id: "asc" }],
      skip: params.sort.startsWith("price") || params.sort === "rating" ? 0 : (params.page - 1) * PAGE_SIZE,
      take: params.sort.startsWith("price") || params.sort === "rating" ? 1000 : PAGE_SIZE,
    }),
  ]);

  let items = rows;
  // Tris calculés (prix d'entrée, note moyenne pondérée) appliqués en mémoire sur l'ensemble filtré.
  if (params.sort === "rating") {
    const score = (p: ProductCard) => (p.ratingSum + 3 * 2) / (p.ratingCount + 2); // moyenne bayésienne
    items = [...rows].sort((a, b) => score(b) - score(a));
  } else if (params.sort.startsWith("price")) {
    const entry = (p: ProductCard) => Number(p.plans[0]?.priceAmount ?? 0n);
    items = [...rows].sort((a, b) => (params.sort === "price_asc" ? entry(a) - entry(b) : entry(b) - entry(a)));
  }
  if (items !== rows) items = items.slice((params.page - 1) * PAGE_SIZE, params.page * PAGE_SIZE);

  return {
    items: items.map((p) => ({ ...p, verification: verificationOf(p.activeVersion) })),
    total,
    page: params.page,
    pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
  };
}

/**
 * Badge de vérification d'une IA publiée : « auto » (orange) = validée par la vérification automatique ;
 * « manual » (vert) = vérifiée en plus par l'équipe. Chaque nouvelle version repart en orange.
 */
export function verificationOf(activeVersion: { manualVerifiedAt: Date | null } | null | undefined): "auto" | "manual" | null {
  if (!activeVersion) return null;
  return activeVersion.manualVerifiedAt ? "manual" : "auto";
}

export const ratingAverage = (p: { ratingSum: number; ratingCount: number }) =>
  p.ratingCount ? Math.round((p.ratingSum / p.ratingCount) * 10) / 10 : null;

export async function getProductPage(slug: string, viewerId?: string | null) {
  const product = await db.product.findUnique({
    where: { slug },
    include: {
      creator: { select: { id: true, userId: true, handle: true, displayName: true, avatarUrl: true, verified: true, bio: true, isDemo: true, payoutWallet: true } },
      category: true,
      media: { orderBy: { sortOrder: "asc" } },
      plans: { where: { active: true }, orderBy: [{ sortOrder: "asc" }, { priceAmount: "asc" }] },
      reviews: { where: { hidden: false }, orderBy: { createdAt: "desc" }, take: 20, include: { user: { select: { displayName: true } } } },
      activeVersion: { select: { version: true, createdAt: true, manualVerifiedAt: true, package: { select: { status: true, runtime: true, metadata: true, config: true } } } },
    },
  });
  if (!product) return null;
  const isOwner = viewerId === product.creator.userId;
  if (product.status !== "PUBLISHED" && !isOwner) return null;
  return { product, isOwner };
}

/** Comptabilise une vue (une par utilisateur et par jour au maximum dans les tendances). */
export async function recordView(productId: string, userId?: string | null) {
  if (userId) {
    const prev = await db.viewHistory.findUnique({ where: { userId_productId: { userId, productId } } });
    await db.viewHistory.upsert({
      where: { userId_productId: { userId, productId } },
      create: { userId, productId },
      update: { viewedAt: new Date() },
    });
    if (prev && Date.now() - prev.viewedAt.getTime() < 86_400_000) return;
  }
  await db.product.update({ where: { id: productId }, data: { viewCount: { increment: 1 } } });
}

export async function toggleFavorite(userId: string, productId: string): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const existing = await tx.favorite.findUnique({ where: { userId_productId: { userId, productId } } });
    if (existing) {
      await tx.favorite.delete({ where: { userId_productId: { userId, productId } } });
      await tx.product.update({ where: { id: productId }, data: { favoriteCount: { decrement: 1 } } });
      return false;
    }
    await tx.favorite.create({ data: { userId, productId } });
    await tx.product.update({ where: { id: productId }, data: { favoriteCount: { increment: 1 } } });
    return true;
  });
}

export const reviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().max(120).optional(),
  body: z.string().trim().min(10).max(4000),
});

/**
 * Avis : réservés aux utilisateurs ayant (eu) un droit d'accès au produit,
 * ce qui en fait des « avis vérifiés ». Un avis par utilisateur, modifiable.
 */
export async function upsertReview(userId: string, productId: string, raw: unknown) {
  const data = reviewSchema.parse(raw);
  const product = await db.product.findUniqueOrThrow({ where: { id: productId }, include: { creator: true } });
  if (product.creator.userId === userId) throw new Error("own_product");
  const hadAccess = (await db.entitlement.count({ where: { userId, productId } })) > 0;
  if (!hadAccess) throw new Error("not_a_customer");

  return db.$transaction(async (tx) => {
    const prev = await tx.review.findUnique({ where: { productId_userId: { productId, userId } } });
    const review = await tx.review.upsert({
      where: { productId_userId: { productId, userId } },
      create: { productId, userId, ...data, verified: true },
      update: { ...data, verified: true },
    });
    await tx.product.update({
      where: { id: productId },
      data: prev
        ? { ratingSum: { increment: data.rating - prev.rating } }
        : { ratingSum: { increment: data.rating }, ratingCount: { increment: 1 } },
    });
    return review;
  });
}

/** Recommandations : produits des catégories que l'utilisateur consulte ou possède, qu'il n'a pas encore. */
export async function recommendationsFor(userId: string, take = 8) {
  const [views, owned] = await Promise.all([
    db.viewHistory.findMany({ where: { userId }, orderBy: { viewedAt: "desc" }, take: 30, include: { product: { select: { categoryId: true, type: true } } } }),
    db.entitlement.findMany({ where: { userId }, select: { productId: true } }),
  ]);
  const exclude = new Set([...owned.map((o) => o.productId), ...views.map((v) => v.productId)]);
  const categories = [...new Set(views.map((v) => v.product.categoryId).filter((c): c is string => !!c))];
  const types = [...new Set(views.map((v) => v.product.type))];
  if (!categories.length && !types.length) return [];
  return db.product.findMany({
    where: {
      status: "PUBLISHED",
      id: { notIn: [...exclude] },
      OR: [{ categoryId: { in: categories } }, { type: { in: types } }],
    },
    select: productCardSelect,
    orderBy: [{ usersCount: "desc" }, { ratingCount: "desc" }],
    take,
  });
}
