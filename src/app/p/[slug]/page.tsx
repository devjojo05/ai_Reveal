import { notFound } from "next/navigation";
import Link from "next/link";
import { Award, BadgeCheck, Check, Star } from "lucide-react";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { getCurrentUser } from "@/server/auth/current";
import { getProductPage, recordView } from "@/server/catalog/catalog";
import { usableEntitlements } from "@/server/billing/entitlements";
import { getSetting } from "@/server/settings";
import { solanaConfigured } from "@/server/payments/solana";
import { getDictionary } from "@/i18n/server";
import { format } from "@/i18n";
import { compact, dateFmt, money, planPrice, ratingOf } from "@/lib/format";
import { ProductLogo } from "@/components/market/product-card";
import { PurchasePanel, ReportForm, ReviewForm } from "@/components/market/purchase";
import { Playground } from "@/components/market/playground";
import { ActionButton } from "@/components/forms/api-form";
import { Alert, Badge, Card, CardContent } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button";
import { Container, Section } from "@/components/ui/kit";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = await db.product.findUnique({ where: { slug }, select: { name: true, tagline: true, status: true } });
  return p && p.status === "PUBLISHED" ? { title: p.name, description: p.tagline } : { title: "IA" };
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await getCurrentUser();
  const page = await getProductPage(slug, user?.id);
  if (!page) notFound();
  const { product: p, isOwner } = page;
  const [{ t, locale }, entitlements, favorite, dailyRuns, pastSubs] = await Promise.all([
    getDictionary(),
    user ? usableEntitlements(user.id, p.id) : Promise.resolve([]),
    user ? db.favorite.findUnique({ where: { userId_productId: { userId: user.id, productId: p.id } } }) : null,
    getSetting("playground.daily_runs"),
    user ? db.subscription.count({ where: { userId: user.id, productId: p.id } }) : 0,
  ]);
  if (!isOwner && p.status === "PUBLISHED") await recordView(p.id, user?.id);
  const everHadAccess = user ? (await db.entitlement.count({ where: { userId: user.id, productId: p.id } })) > 0 : false;

  const P = t.product;
  const rating = ratingOf(p);
  const owns = (planId: string) => entitlements.some((e) => e.planId === planId);
  const hasAccess = entitlements.length > 0;
  const solanaReady = solanaConfigured();
  const runEndpoint = isOwner ? `/api/v1/studio/products/${p.id}/test` : `/api/v1/products/${p.slug}/run`;

  const planLabel = (kind: string) =>
    kind === "FREE" ? P.getFree : kind === "SUBSCRIPTION" ? P.subscribe : kind === "USAGE" ? P.buyCredits : P.buy;

  return (
    <Container size="lg">
      {p.status !== "PUBLISHED" && (
        <Alert tone="warning" className="mb-6">
          {P.preview} {p.status === "REJECTED" && p.rejectionReason && format(P.rejected, { reason: p.rejectionReason })}
        </Alert>
      )}

      <div className="flex flex-col gap-6 md:flex-row md:items-start">
        <ProductLogo name={p.name} url={p.logoUrl} size={72} />
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-3xl font-semibold tracking-tight">{p.name}</h1>
            <Badge variant="outline">{t.market.types[p.type]}</Badge>
            {p.isDemo && <Badge variant="warning">{t.common.demoData}</Badge>}
          </div>
          <p className="mt-2 max-w-2xl text-muted-foreground">{p.tagline}</p>
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
            <Link href={`/@${p.creator.handle}`} className="flex items-center gap-1 hover:text-foreground">
              {P.by} <span className="text-foreground">{p.creator.displayName}</span>
              {p.creator.verified && <BadgeCheck className="size-4" aria-label={t.store.verified} />}
            </Link>
            {p.creator.user._count.programApplications > 0 && (
              <Badge variant="outline"><Award className="size-3" aria-hidden /> {t.store.founder}</Badge>
            )}
            {rating != null && (
              <span className="flex items-center gap-1 tabular-nums">
                <Star className="size-4 fill-current" aria-hidden /> {rating.toFixed(1)} · {p.ratingCount} {P.reviews.toLowerCase()}
              </span>
            )}
            <span className="tabular-nums">{format(t.market.users, { n: compact(p.usersCount, locale) })}</span>
            <span className="tabular-nums">{format(t.market.sales, { n: compact(p.salesCount, locale) })}</span>
            {p.activeVersion && <span>{format(P.version, { v: p.activeVersion.version })}</span>}
          </div>
        </div>
        <div className="flex gap-2">
          {user && !isOwner && (
            <ActionButton
              endpoint={`/api/v1/products/${p.slug}/favorite`}
              label={favorite ? P.unfavorite : P.favorite}
              variant={favorite ? "secondary" : "outline"}
            />
          )}
          {p.demoEnabled && <ButtonLink href="#try" variant="outline" size="sm">{P.tryIt}</ButtonLink>}
        </div>
      </div>

      <div className="mt-10 grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0">
          {p.media.length > 0 && (
            <div className="mb-6 flex snap-x gap-3 overflow-x-auto pb-2">
              {p.media.map((m) =>
                m.kind === "VIDEO" ? (
                  <video key={m.id} src={m.url} controls preload="metadata" className="h-56 shrink-0 snap-start rounded-lg border bg-black" aria-label={m.alt ?? ""} />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={m.id} src={m.url} alt={m.alt ?? ""} className="h-56 shrink-0 snap-start rounded-lg border object-cover" loading="lazy" />
                ),
              )}
            </div>
          )}

          <Card>
            <CardContent>
              <div className="whitespace-pre-line text-sm leading-relaxed">{p.description}</div>
              {p.features.length > 0 && (
                <>
                  <h2 className="mt-6 text-sm font-semibold">{P.features}</h2>
                  <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                    {p.features.map((f) => (
                      <li key={f} className="flex items-start gap-2 text-sm">
                        <Check className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden /> {f}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </CardContent>
          </Card>

          <div id="try" className="scroll-mt-24">
            <Section title={P.playground} description={isOwner ? P.playgroundOwner : format(P.playgroundHint, { n: dailyRuns })}>
              {!p.demoEnabled && !isOwner && !hasAccess ? (
                <p className="text-sm text-muted-foreground">{P.demoDisabled}</p>
              ) : !user ? (
                <ButtonLink href={`/login?next=/p/${p.slug}`} variant="secondary">{P.loginToTry}</ButtonLink>
              ) : (
                <Playground endpoint={runEndpoint} mode={isOwner ? "owner" : hasAccess ? "paid" : "playground"} hint={P.realOutput} />
              )}
            </Section>
          </div>

          {p.documentation && (
            <Section title={P.documentation}>
              <div className="whitespace-pre-line text-sm leading-relaxed">{p.documentation}</div>
            </Section>
          )}

          {p.apiEnabled && (
            <Section title={P.apiTitle} description={P.apiHint}>
              <pre className="overflow-x-auto rounded-md bg-muted p-4 font-mono text-xs leading-relaxed">{`curl -X POST ${env().APP_URL}/api/v1/products/${p.slug}/run \\
  -H "Authorization: Bearer $AIM_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"messages":[{"role":"user","content":"Bonjour"}]}'`}</pre>
            </Section>
          )}

          <Section title={`${P.reviews} (${p.ratingCount})`} description={P.reviewOnlyCustomers}>
            {user && !isOwner && everHadAccess && (
              <div className="mb-6">
                <ReviewForm slug={p.slug} />
              </div>
            )}
            {p.reviews.length === 0 ? (
              <p className="text-sm text-muted-foreground">{P.noReviews}</p>
            ) : (
              <ul className="flex flex-col divide-y">
                {p.reviews.map((r) => (
                  <li key={r.id} className="py-4 first:pt-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span aria-label={`${r.rating}/5`}>{"★".repeat(r.rating)}<span className="text-muted-foreground">{"★".repeat(5 - r.rating)}</span></span>
                      {r.title && <span className="font-medium">{r.title}</span>}
                      {r.verified && <Badge variant="success">{P.verified}</Badge>}
                    </div>
                    <p className="mt-1.5 whitespace-pre-line text-sm text-muted-foreground">{r.body}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{r.user.displayName} · {dateFmt(r.createdAt, locale)}</p>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {user && !isOwner && (
            <div className="mt-4">
              <ReportForm productId={p.id} />
            </div>
          )}
        </div>

        <aside className="flex flex-col gap-3 lg:sticky lg:top-20 lg:self-start">
          <h2 className="text-sm font-semibold">{P.plans}</h2>
          {p.plans.length === 0 && <p className="text-sm text-muted-foreground">{P.noPlans}</p>}
          {p.plans.map((plan) => (
            <Card key={plan.id}>
              <CardContent className="p-5">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="font-medium">{plan.name}</h3>
                  <Badge variant="outline">{t.market.models[plan.kind]}</Badge>
                </div>
                <p className="mt-2 text-2xl font-semibold tabular-nums tracking-tight">{planPrice(plan, t, locale)}</p>
                {plan.kind === "USAGE" && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {format(P.perUnit, { price: money(plan.priceAmount, plan.currency, locale), unit: plan.unitName, min: plan.minQuantity })}
                  </p>
                )}
                {plan.description && <p className="mt-2 text-sm text-muted-foreground">{plan.description}</p>}
                <ul className="mt-3 flex flex-col gap-1.5 text-sm">
                  {plan.requestQuota != null && <li className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-foreground" />{format(P.quota, { n: compact(plan.requestQuota, locale) })}</li>}
                  {plan.includedUnits > 0n && <li className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-foreground" />{format(P.included, { n: plan.includedUnits.toString() })}</li>}
                  {plan.kind === "ONE_TIME" && <li className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-foreground" />{plan.licenseDays ? format(P.license, { days: plan.licenseDays }) : P.lifetime}</li>}
                  {plan.seats > 1 && <li className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-foreground" />{format(P.seats, { n: plan.seats })}</li>}
                  {plan.apiAccess && <li className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-foreground" />{P.apiAccess}</li>}
                  {plan.features.map((f) => <li key={f} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-foreground" />{f}</li>)}
                </ul>
                <div className="mt-4">
                  {isOwner ? null : (
                    <PurchasePanel
                      plan={{ id: plan.id, kind: plan.kind, currency: plan.currency, minQuantity: plan.minQuantity, unitName: plan.unitName, trialDays: plan.trialDays }}
                      label={planLabel(plan.kind)}
                      solanaReady={solanaReady}
                      loggedIn={Boolean(user)}
                      owned={owns(plan.id)}
                      trialAvailable={pastSubs === 0}
                      productSlug={p.slug}
                    />
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
          <Link href={`/@${p.creator.handle}`} className="text-center text-xs text-muted-foreground hover:text-foreground">{P.viewStore} →</Link>
        </aside>
      </div>
    </Container>
  );
}
