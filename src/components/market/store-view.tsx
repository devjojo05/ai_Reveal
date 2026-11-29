import { BadgeCheck, ExternalLink } from "lucide-react";
import { db } from "@/server/db";
import { searchProducts } from "@/server/catalog/catalog";
import { getDictionary } from "@/i18n/server";
import { format, intlLocale } from "@/i18n";
import { formatBps } from "@/lib/money";
import { money } from "@/lib/format";
import { ProductGrid, ProductLogo } from "./product-card";
import { Badge } from "@/components/ui/primitives";
import { Container, Empty } from "@/components/ui/kit";

/** Boutique d'un créateur : identité visuelle, présentation, catalogue, promotions. */
export async function StoreView({ creatorId }: { creatorId: string }) {
  const [{ t, locale }, creator] = await Promise.all([
    getDictionary(),
    db.creatorProfile.findUniqueOrThrow({ where: { id: creatorId } }),
  ]);
  const now = new Date();
  const [products, promos] = await Promise.all([
    searchProducts({ creatorId, sort: "popular", page: 1 }),
    db.discountCode.findMany({
      where: {
        creatorId, autoApply: true, active: true,
        AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gte: now } }] }],
      },
      include: { product: { select: { name: true } } },
    }),
  ]);
  return (
    <div>
      {/* Bannière du créateur, ou quadrillage fin noir et blanc par défaut. */}
      <div
        className={`relative h-40 border-b sm:h-56 ${creator.bannerUrl ? "" : "grid-lines"}`}
        style={creator.bannerUrl ? { background: `center / cover no-repeat url(${JSON.stringify(creator.bannerUrl)})` } : undefined}
      />
      <Container size="xl" className="-mt-12 pt-0">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="rounded-xl border-4 border-background bg-background">
            <ProductLogo name={creator.displayName} url={creator.avatarUrl} size={88} />
          </div>
          <div className="flex-1 pb-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">{creator.displayName}</h1>
              {creator.verified && <Badge variant="primary"><BadgeCheck className="size-3.5" /> {t.store.verified}</Badge>}
              {creator.isDemo && <Badge variant="warning">{t.common.demoData}</Badge>}
            </div>
            <p className="text-sm text-muted-foreground">@{creator.handle}</p>
          </div>
          {creator.website && (
            <a href={creator.website} target="_blank" rel="noopener noreferrer nofollow" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              {new URL(creator.website).hostname} <ExternalLink className="size-3.5" />
            </a>
          )}
        </div>

        {creator.bio && <p className="mt-6 max-w-3xl whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{creator.bio}</p>}

        {(promos.length > 0 || creator.affiliateEnabled) && (
          <div className="mt-6 flex flex-wrap gap-2">
            {promos.map((p) => (
              <Badge key={p.id} variant="primary">
                {format(t.store.promo, { label: p.percentBps != null ? `-${p.percentBps / 100} %` : `-${money(p.amountOff ?? 0n, p.currency ?? "USDC", locale)}` })}
                {p.product ? ` · ${p.product.name}` : ""}
              </Badge>
            ))}
            {creator.affiliateEnabled && creator.affiliateBps > 0 && (
              <Badge variant="outline">{format(t.store.affiliate, { rate: formatBps(creator.affiliateBps, intlLocale(locale)) })}</Badge>
            )}
          </div>
        )}

        <h2 className="mb-4 mt-10 text-sm font-semibold text-muted-foreground">{t.store.products}</h2>
        {products.items.length === 0 ? <Empty>{t.store.empty}</Empty> : <ProductGrid items={products.items} t={t} locale={locale} />}
      </Container>
    </div>
  );
}
