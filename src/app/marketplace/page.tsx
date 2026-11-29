import Link from "next/link";
import { Search } from "lucide-react";
import { db } from "@/server/db";
import { getCurrentUser } from "@/server/auth/current";
import { PRODUCT_TYPES, recommendationsFor, searchProducts, searchSchema, SORTS } from "@/server/catalog/catalog";
import { getDictionary } from "@/i18n/server";
import { format } from "@/i18n";
import { ProductGrid, resultsLabel } from "@/components/market/product-card";
import { Button, ButtonLink } from "@/components/ui/button";
import { Input } from "@/components/ui/primitives";
import { Container, Empty, Select } from "@/components/ui/kit";

export const metadata = { title: "Marketplace" };

type SP = Record<string, string | undefined>;

export default async function MarketplacePage({ searchParams }: { searchParams: Promise<SP> }) {
  const raw = await searchParams;
  const parsed = searchSchema.safeParse(raw);
  const params = parsed.success ? parsed.data : searchSchema.parse({});
  const [{ t, locale }, user, categories, result] = await Promise.all([
    getDictionary(),
    getCurrentUser(),
    db.category.findMany({ orderBy: [{ sortOrder: "asc" }, { slug: "asc" }] }),
    searchProducts(params),
  ]);
  const M = t.market;
  const filtered = Boolean(params.q || params.category || params.type || params.model);
  const recos = user && !filtered && params.page === 1 ? await recommendationsFor(user.id, 3) : [];
  const pageHref = (page: number) => `/marketplace?${new URLSearchParams({ ...Object.fromEntries(Object.entries(raw).filter(([, v]) => v)), page: String(page) } as Record<string, string>)}`;

  return (
    <Container size="xl">
      <h1 className="text-3xl font-semibold tracking-tight">{M.title}</h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">{M.subtitle}</p>

      <form className="mt-8 grid gap-3 md:grid-cols-[1fr_auto_auto_auto_auto_auto]" action="/marketplace" method="get" role="search">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input name="q" defaultValue={params.q} placeholder={M.search} className="pl-9" aria-label={M.search} />
        </div>
        <Select name="category" defaultValue={params.category ?? ""} aria-label={M.allCategories}>
          <option value="">{M.allCategories}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.slug}>{locale === "fr" ? c.nameFr : c.nameEn}</option>
          ))}
        </Select>
        <Select name="type" defaultValue={params.type ?? ""} aria-label={M.allTypes}>
          <option value="">{M.allTypes}</option>
          {PRODUCT_TYPES.map((ty) => (
            <option key={ty} value={ty}>{M.types[ty]}</option>
          ))}
        </Select>
        <Select name="model" defaultValue={params.model ?? ""} aria-label={M.allModels}>
          <option value="">{M.allModels}</option>
          {(["SUBSCRIPTION", "ONE_TIME", "USAGE", "FREE"] as const).map((m) => (
            <option key={m} value={m}>{M.models[m]}</option>
          ))}
        </Select>
        <Select name="sort" defaultValue={params.sort} aria-label={M.sortLabel}>
          {SORTS.map((s) => (
            <option key={s} value={s}>{M.sorts[s]}</option>
          ))}
        </Select>
        <div className="flex gap-2">
          <Button type="submit">{M.apply}</Button>
          {filtered && <ButtonLink href="/marketplace" variant="ghost">{M.reset}</ButtonLink>}
        </div>
      </form>

      {recos.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-4 text-sm font-semibold text-muted-foreground">{M.recommended}</h2>
          <ProductGrid items={recos} t={t} locale={locale} />
        </section>
      )}

      <section className="mt-10">
        <p className="mb-4 text-sm text-muted-foreground">{resultsLabel(t, result.total)}</p>
        {result.items.length === 0 ? (
          <Empty>{filtered ? M.empty : M.emptyCatalog}</Empty>
        ) : (
          <ProductGrid items={result.items} t={t} locale={locale} />
        )}
        {result.pages > 1 && (
          <nav className="mt-8 flex items-center justify-center gap-3 text-sm" aria-label="Pagination">
            {result.page > 1 && <Link href={pageHref(result.page - 1)} className="text-muted-foreground hover:text-foreground">← {M.previous}</Link>}
            <span className="tabular-nums text-muted-foreground">{format(M.page, { page: result.page, pages: result.pages })}</span>
            {result.page < result.pages && <Link href={pageHref(result.page + 1)} className="text-muted-foreground hover:text-foreground">{M.next} →</Link>}
          </nav>
        )}
      </section>
    </Container>
  );
}
