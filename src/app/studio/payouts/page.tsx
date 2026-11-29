import Link from "next/link";
import { db } from "@/server/db";
import { requireCreatorPage } from "@/server/studio/current";
import { availableBalance } from "@/server/studio/studio";
import { balancesFor } from "@/server/billing/ledger";
import { solanaConfig, type ExpectedPayment } from "@/server/payments/solana";
import { getDictionary } from "@/i18n/server";
import { dateFmt, money } from "@/lib/format";
import { ApiForm } from "@/components/forms/api-form";
import { Alert, Badge, Field, Input } from "@/components/ui/primitives";
import { Empty, PageHeader, Section, Select, Stat, StatGrid, Table } from "@/components/ui/kit";

/**
 * Gains du créateur. Les paiements étant en crypto, la part du créateur arrive
 * DIRECTEMENT sur son wallet à chaque vente : il n'y a rien à retirer. Un retrait
 * n'est possible que si un solde positif existe (ajustement, commission d'affiliation…).
 */
export default async function PayoutsPage() {
  const { creator } = await requireCreatorPage("/studio/payouts");
  const [{ t, locale }, balances, history, receipts] = await Promise.all([
    getDictionary(),
    balancesFor("creator", creator.id),
    db.payoutRequest.findMany({ where: { creatorId: creator.id }, orderBy: { createdAt: "desc" }, take: 50 }),
    db.order.findMany({
      where: { creatorId: creator.id, provider: "SOLANA", status: { in: ["PAID", "REFUNDED"] } },
      orderBy: { paidAt: "desc" },
      take: 50,
      include: { product: { select: { name: true } } },
    }),
  ]);
  const available = await Promise.all(balances.map(async (b) => ({ ...b, available: await availableBalance(creator.id, b.currency) })));
  const positive = available.filter((b) => b.available > 0n);
  const cluster = solanaConfig().cluster;
  const S = t.studio;
  const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}${cluster === "mainnet-beta" ? "" : `?cluster=${cluster}`}`;
  const creatorShare = (e: unknown) => (e as ExpectedPayment | null)?.transfers.find((x) => x.role === "creator")?.amount ?? "0";

  return (
    <div>
      <PageHeader title={S.nav.payouts} subtitle={S.directPayouts} />
      {creator.payoutWallet ? (
        <Alert tone="info" className="mt-6">
          {S.payoutWallet} : <span className="break-all font-mono text-xs">{creator.payoutWallet}</span>
        </Alert>
      ) : (
        <Alert tone="warning" className="mt-6">
          {S.walletHint} <Link href="/studio/store" className="underline">{S.storeTitle} →</Link>
        </Alert>
      )}

      {available.length > 0 && (
        <StatGrid>
          {available.map((b) => <Stat key={b.code} label={`${S.balance} (${b.currency})`} value={money(b.available, b.currency, locale)} tone={b.available < 0n ? "danger" : undefined} hint={b.available < 0n ? S.usdOwed : undefined} />)}
        </StatGrid>
      )}

      <Section title={S.receipts}>
        {receipts.length === 0 ? (
          <Empty>{S.noData}</Empty>
        ) : (
          <Table head={[t.dash.date, t.dash.product, S.amount, t.dash.status, "Transaction"]}>
            {receipts.map((o) => (
              <tr key={o.id}>
                <td className="text-muted-foreground">{o.paidAt ? dateFmt(o.paidAt, locale, "short") : "—"}</td>
                <td>{o.product.name}</td>
                <td className="tabular-nums">{money(creatorShare(o.expected), o.currency, locale)}</td>
                <td><Badge variant={o.status === "PAID" ? "success" : "outline"}>{t.checkout.statuses[o.status]}</Badge></td>
                <td>{o.providerRef && <a className="font-mono text-xs text-primary hover:underline" href={explorer(o.providerRef)} target="_blank" rel="noopener noreferrer">{o.providerRef.slice(0, 14)}…</a>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      {positive.length > 0 && (
        <Section title={S.requestPayout}>
          <ApiForm endpoint="/api/v1/studio/payouts" submitLabel={S.requestPayout} successText={S.payoutRequested} resetOnSuccess extra={{ method: "SOLANA" }}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={S.currency} htmlFor="currency">
                <Select id="currency" name="currency">
                  {positive.map((b) => <option key={b.currency} value={b.currency}>{b.currency}</option>)}
                </Select>
              </Field>
              <Field label={S.amount} htmlFor="amount"><Input id="amount" name="amount" inputMode="decimal" required /></Field>
            </div>
          </ApiForm>
        </Section>
      )}

      {history.length > 0 && (
        <Section title={S.payoutHistory}>
          <Table head={[t.dash.date, S.amount, t.dash.status, "Réf."]}>
            {history.map((p) => (
              <tr key={p.id}>
                <td className="text-muted-foreground">{dateFmt(p.createdAt, locale, "short")}</td>
                <td className="tabular-nums">{money(p.amount, p.currency, locale)}</td>
                <td><Badge variant={p.status === "PAID" ? "success" : p.status === "REJECTED" ? "danger" : "outline"}>{S.payoutStatuses[p.status]}</Badge></td>
                <td className="font-mono text-xs text-muted-foreground">{p.reference ?? p.note ?? ""}</td>
              </tr>
            ))}
          </Table>
        </Section>
      )}
    </div>
  );
}
