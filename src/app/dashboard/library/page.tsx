import { requireUser } from "@/server/auth/current";
import { db } from "@/server/db";
import { productCardSelect, recommendationsFor } from "@/server/catalog/catalog";
import { getDictionary } from "@/i18n/server";
import { ProductGrid } from "@/components/market/product-card";
import { Empty, Section } from "@/components/ui/kit";

export const metadata = { title: "Favoris" };

export default async function LibraryPage() {
  const user = await requireUser("/dashboard/library");
  const [{ t, locale }, favs, views, recos] = await Promise.all([
    getDictionary(),
    db.favorite.findMany({ where: { userId: user.id, product: { status: "PUBLISHED" } }, orderBy: { createdAt: "desc" }, include: { product: { select: productCardSelect } } }),
    db.viewHistory.findMany({ where: { userId: user.id, product: { status: "PUBLISHED" } }, orderBy: { viewedAt: "desc" }, take: 9, include: { product: { select: productCardSelect } } }),
    recommendationsFor(user.id, 6),
  ]);
  return (
    <div>
      <Section title={t.dash.favorites}>
        {favs.length ? <ProductGrid items={favs.map((f) => f.product)} t={t} locale={locale} /> : <Empty>{t.dash.noFavorites}</Empty>}
      </Section>
      <Section title={t.dash.history}>
        {views.length ? <ProductGrid items={views.map((v) => v.product)} t={t} locale={locale} /> : <Empty>{t.dash.noHistory}</Empty>}
      </Section>
      {recos.length > 0 && (
        <Section title={t.market.recommended}>
          <ProductGrid items={recos} t={t} locale={locale} />
        </Section>
      )}
    </div>
  );
}
