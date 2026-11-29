import Link from "next/link";
import { Award, BadgeCheck, Star, Users } from "lucide-react";
import type { Dictionary, Locale } from "@/i18n";
import { format } from "@/i18n";
import type { ProductCard as Card } from "@/server/catalog/catalog";
import { compact, planPrice, ratingOf } from "@/lib/format";
import { Badge } from "@/components/ui/primitives";

export function ProductLogo({ name, url, size = 44 }: { name: string; url?: string | null; size?: number }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" width={size} height={size} className="shrink-0 rounded-md border object-cover" style={{ width: size, height: size }} />;
  }
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-md border bg-foreground font-semibold text-background"
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function ProductCardView({ p, t, locale }: { p: Card; t: Dictionary; locale: Locale }) {
  const rating = ratingOf(p);
  const entry = p.plans[0];
  const featured = p.featuredUntil && new Date(p.featuredUntil) > new Date();
  return (
    <Link
      href={`/p/${p.slug}`}
      className="group relative flex flex-col overflow-hidden rounded-lg border bg-card p-5 transition-[transform,box-shadow] duration-200 hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[4px_4px_0_var(--foreground)]"
    >
      <div className="flex items-start gap-3">
        <ProductLogo name={p.name} url={p.logoUrl} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate font-medium">{p.name}</h3>
            {p.isDemo && <Badge variant="warning">{t.market.demo}</Badge>}
            {featured && <Badge variant="primary">{t.market.featured}</Badge>}
          </div>
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted-foreground">
            @{p.creator.handle}
            {p.creator.verified && <BadgeCheck className="size-3.5" aria-label={t.store.verified} />}
            {p.creator.user._count.programApplications > 0 && <Award className="size-3.5" aria-label={t.store.founder} />}
          </p>
        </div>
      </div>
      <p className="mt-3 line-clamp-2 flex-1 text-sm leading-relaxed text-muted-foreground">{p.tagline}</p>
      <div className="mt-4 flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-3">
          <Badge variant="outline">{t.market.types[p.type]}</Badge>
          {rating != null && (
            <span className="flex items-center gap-1 tabular-nums">
              <Star className="size-3.5 fill-current" aria-hidden /> {rating.toFixed(1)} ({p.ratingCount})
            </span>
          )}
          {p.usersCount > 0 && (
            <span className="hidden items-center gap-1 tabular-nums sm:flex">
              <Users className="size-3.5" aria-hidden /> {compact(p.usersCount, locale)}
            </span>
          )}
        </span>
        {entry && (
          <span className="whitespace-nowrap font-medium text-foreground">
            {entry.kind === "FREE" ? t.market.free : `${t.market.from} ${planPrice(entry, t, locale)}`}
          </span>
        )}
      </div>
    </Link>
  );
}

export function ProductGrid({ items, t, locale }: { items: Card[]; t: Dictionary; locale: Locale }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((p) => (
        <ProductCardView key={p.id} p={p} t={t} locale={locale} />
      ))}
    </div>
  );
}

export const resultsLabel = (t: Dictionary, n: number) => format(t.market.results, { n });
