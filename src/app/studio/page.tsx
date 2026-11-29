import Link from "next/link";
import { db } from "@/server/db";
import { requireUser } from "@/server/auth/current";
import { getSetting } from "@/server/settings";
import { creatorAnalytics } from "@/server/studio/analytics";
import { getDictionary } from "@/i18n/server";
import { format, intlLocale } from "@/i18n";
import { formatBps, isCurrency, toDisplayNumber } from "@/lib/money";
import { money } from "@/lib/format";
import { ApiForm } from "@/components/forms/api-form";
import { RevenueChart } from "@/components/charts/revenue-chart";
import { Alert, Badge, Field, Input } from "@/components/ui/primitives";
import { Empty, PageHeader, Section, Stat, StatGrid, Table } from "@/components/ui/kit";

const PERIODS = [7, 30, 90, 365];

export default async function StudioHome({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const user = await requireUser("/studio");
  const [{ t, locale }, creator, { days: d }] = await Promise.all([
    getDictionary(),
    db.creatorProfile.findUnique({ where: { userId: user.id } }),
    searchParams,
  ]);
  const S = t.studio;

  if (!creator) {
    const rate = formatBps(await getSetting("commission.standard_bps"), intlLocale(locale));
    return (
      <div className="mx-auto max-w-lg py-6">
        <PageHeader title={S.onboardingTitle} subtitle={format(S.onboardingText, { rate })} />
        <div className="mt-6">
          {(
            <ApiForm endpoint="/api/v1/studio/creator" submitLabel={S.open} redirectTo="/studio/products">
              <Field label={S.storeName} htmlFor="displayName">
                <Input id="displayName" name="displayName" required minLength={2} maxLength={60} defaultValue={user.displayName} />
              </Field>
              <Field label={S.handle} htmlFor="handle" hint={S.handleHint}>
                <Input id="handle" name="handle" required pattern="[a-z0-9][a-z0-9-]{2,29}" maxLength={30} autoCapitalize="none" />
              </Field>
            </ApiForm>
          )}
        </div>
      </div>
    );
  }

  const days = PERIODS.includes(Number(d)) ? Number(d) : 30;
  const a = await creatorAnalytics(creator.id, { from: new Date(Date.now() - days * 86_400_000), to: new Date() });
  const cur = a.mainCurrency;
  const main = a.revenue.find((r) => r.currency === cur);
  const fmt = (v: bigint, c = cur ?? "USDC") => money(v, c, locale);
  const runs = a.usage.OK?.count ?? 0;
  const errors = a.usage.ERROR?.count ?? 0;

  return (
    <div>
      <PageHeader
        title={creator.displayName}
        subtitle={`@${creator.handle}`}
        actions={
          <div className="flex items-center gap-1 rounded-md border p-1 text-sm" role="group" aria-label={S.period}>
            {PERIODS.map((p) => (
              <Link key={p} href={`/studio?days=${p}`} className={`rounded px-2.5 py-1 ${p === days ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground"}`}>
                {format(S.days, { n: p })}
              </Link>
            ))}
          </div>
        }
      />

      <StatGrid>
        <Stat label={S.revenue} value={main ? fmt(main.gross) : "—"} hint={a.revenue.length > 1 ? a.revenue.filter((r) => r.currency !== cur).map((r) => fmt(r.gross, r.currency)).join(" · ") : undefined} />
        <Stat label={S.net} value={main ? fmt(main.net) : "—"} hint={main ? `${S.commissions} ${fmt(main.commissions)} · ${S.fees} ${fmt(main.fees)}` : undefined} />
        <Stat label={S.sales} value={a.salesCount} hint={`${S.newCustomers} : ${a.newCustomers}`} />
        <Stat label={S.conversion} value={a.conversionRate == null ? "—" : new Intl.NumberFormat(intlLocale(locale), { style: "percent", maximumFractionDigits: 1 }).format(a.conversionRate)} hint={`${S.views} : ${a.uniqueViewers}`} />
        <Stat label={S.subscribers} value={a.activeSubscribers} />
        <Stat label={S.mrr} value={a.mrr[0] ? fmt(a.mrr[0].mrr, a.mrr[0].currency) : "—"} hint={a.mrr[0] ? `${S.arr} : ${fmt(a.mrr[0].arr, a.mrr[0].currency)}` : undefined} />
        <Stat label={S.runs} value={runs} hint={errors ? `${S.errors} : ${errors}` : undefined} tone={errors > runs / 10 && errors > 0 ? "danger" : undefined} />
        <Stat label={S.infraCost} value={money(a.infraCostUsdc, "USDC", locale)} hint={S.usdOwed} />
      </StatGrid>

      <Section title={S.revenue}>
        {cur && isCurrency(cur) && a.salesCount > 0 ? (
          <RevenueChart
            title={format(S.chart, { currency: cur })}
            tableLabel={S.dataTable}
            salesLabel={S.sales}
            data={a.series.map((p) => ({ date: p.date, value: toDisplayNumber(p.gross, cur), label: fmt(p.gross), sales: p.sales }))}
          />
        ) : (
          <Empty>{S.noData}</Empty>
        )}
      </Section>

      <Section title={S.balance}>
        {a.balances.length === 0 ? (
          <Empty>{S.noBalance}</Empty>
        ) : (
          <div className="flex flex-wrap gap-6">
            {a.balances.map((b) => (
              <div key={b.code}>
                <p className="text-xs text-muted-foreground">{b.currency}</p>
                <p className={`text-xl font-semibold tabular-nums ${b.balance < 0n ? "text-danger" : ""}`}>{fmt(b.balance, b.currency)}</p>
              </div>
            ))}
            <Link href="/studio/payouts" className="self-end text-sm text-primary hover:underline">{S.requestPayout} →</Link>
          </div>
        )}
      </Section>

      <Section title={S.performance}>
        {a.products.length === 0 ? (
          <Empty><Link href="/studio/products" className="text-primary hover:underline">{S.newProduct} →</Link></Empty>
        ) : (
          <Table head={[S.name, t.dash.status, S.sales, S.customers, S.views, t.product.rating]}>
            {a.products.map((p) => (
              <tr key={p.id}>
                <td><Link href={`/studio/products/${p.id}`} className="hover:underline">{p.name}</Link></td>
                <td><Badge variant={p.status === "PUBLISHED" ? "success" : "outline"}>{S.statuses[p.status]}</Badge></td>
                <td className="tabular-nums">{p.salesCount}</td>
                <td className="tabular-nums">{p.usersCount}</td>
                <td className="tabular-nums">{p.viewCount}</td>
                <td className="tabular-nums">{p.rating == null ? "—" : `${p.rating.toFixed(1)} (${p.ratingCount})`}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </div>
  );
}
