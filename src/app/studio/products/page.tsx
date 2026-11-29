import Link from "next/link";
import { db } from "@/server/db";
import { requireCreatorPage } from "@/server/studio/current";
import { getDictionary } from "@/i18n/server";
import { ApiForm } from "@/components/forms/api-form";
import { ProductFields } from "@/components/studio/product-fields";
import { ProductLogo } from "@/components/market/product-card";
import { Badge } from "@/components/ui/primitives";
import { Empty, PageHeader, Section } from "@/components/ui/kit";

export default async function StudioProducts() {
  const { creator } = await requireCreatorPage("/studio/products");
  const [{ t, locale }, products, categories] = await Promise.all([
    getDictionary(),
    db.product.findMany({ where: { creatorId: creator.id }, orderBy: { updatedAt: "desc" }, include: { _count: { select: { plans: true } } } }),
    db.category.findMany({ orderBy: { sortOrder: "asc" } }),
  ]);
  const S = t.studio;
  return (
    <div>
      <PageHeader title={S.nav.products} />
      <Section title={S.nav.products}>
        {products.length === 0 ? (
          <Empty>{S.noProducts}</Empty>
        ) : (
          <ul className="flex flex-col divide-y">
            {products.map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-3">
                <ProductLogo name={p.name} url={p.logoUrl} size={36} />
                <div className="min-w-0 flex-1">
                  <Link href={`/studio/products/${p.id}`} className="font-medium hover:underline">{p.name}</Link>
                  <p className="truncate text-xs text-muted-foreground">{p.tagline}</p>
                </div>
                <Badge variant={p.status === "PUBLISHED" ? "success" : p.status === "REJECTED" || p.status === "SUSPENDED" ? "danger" : "outline"}>{S.statuses[p.status]}</Badge>
                <Link href={`/studio/products/${p.id}`} className="text-sm text-primary hover:underline">{S.edit}</Link>
                <Link href={`/p/${p.slug}`} className="text-sm text-muted-foreground hover:text-foreground">{S.view}</Link>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={S.newProduct}>
        <ApiForm endpoint="/api/v1/studio/products" submitLabel={S.create} redirectWithId="/studio/products/">
          <ProductFields t={t} locale={locale} categories={categories} />
        </ApiForm>
      </Section>
    </div>
  );
}
