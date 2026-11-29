import Link from "next/link";
import { requireUser } from "@/server/auth/current";
import { db } from "@/server/db";
import { getDictionary } from "@/i18n/server";
import { format } from "@/i18n";
import { dateFmt, money } from "@/lib/format";
import { ActionButton } from "@/components/forms/api-form";
import { Badge } from "@/components/ui/primitives";
import { Empty, Section, Table } from "@/components/ui/kit";

export const metadata = { title: "Achats" };

export default async function PurchasesPage() {
  const user = await requireUser("/dashboard/purchases");
  const [{ t, locale }, orders, subs] = await Promise.all([
    getDictionary(),
    db.order.findMany({
      where: { buyerId: user.id, status: { in: ["PAID", "REFUNDED", "PENDING"] } },
      include: { product: { select: { name: true, slug: true } }, plan: { select: { name: true } }, invoice: { select: { id: true, number: true } }, disputes: { select: { status: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    db.subscription.findMany({
      where: { userId: user.id },
      include: { product: { select: { name: true, slug: true } }, plan: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const D = t.dash;

  return (
    <div>
      <Section title={D.subscriptions}>
        {subs.length === 0 ? (
          <Empty>{D.noSubscriptions}</Empty>
        ) : (
          <Table head={[D.product, D.plan, D.status, "", ""]}>
            {subs.map((s) => (
              <tr key={s.id}>
                <td><Link href={`/p/${s.product.slug}`} className="hover:underline">{s.product.name}</Link></td>
                <td>{s.plan.name}</td>
                <td>
                  <Badge variant={s.status === "ACTIVE" || s.status === "TRIALING" ? "success" : "outline"}>{s.status}</Badge>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {s.cancelAtPeriodEnd ? format(D.cancelsOn, { date: dateFmt(s.currentPeriodEnd, locale) }) : format(D.periodEnd, { date: dateFmt(s.currentPeriodEnd, locale) })}
                  </p>
                </td>
                <td>
                  {(s.status === "ACTIVE" || s.status === "TRIALING") && !s.cancelAtPeriodEnd && (
                    <ActionButton endpoint={`/api/v1/subscriptions/${s.id}/cancel`} label={D.cancel} confirmText={D.cancelConfirm} />
                  )}
                  {s.cancelAtPeriodEnd && s.currentPeriodEnd > new Date() && s.status === "ACTIVE" && (
                    <ActionButton endpoint={`/api/v1/subscriptions/${s.id}/resume`} label={D.resume} />
                  )}
                </td>
                <td>
                  {!s.providerRef && s.status !== "TRIALING" && (
                    <Link href={`/p/${s.product.slug}`} className="text-xs text-primary hover:underline">{D.renew}</Link>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <Section title={D.orders}>
        {orders.length === 0 ? (
          <Empty>{D.noOrders}</Empty>
        ) : (
          <Table head={[D.date, D.product, D.amount, D.payment, D.status, ""]} minWidth={760}>
            {orders.map((o) => (
              <tr key={o.id}>
                <td className="tabular-nums text-muted-foreground">{dateFmt(o.paidAt ?? o.createdAt, locale, "short")}</td>
                <td>
                  <Link href={`/p/${o.product.slug}`} className="hover:underline">{o.product.name}</Link>
                  <p className="text-xs text-muted-foreground">{o.plan.name}{o.isRenewal ? " ↻" : ""}</p>
                </td>
                <td className="tabular-nums">{money(o.total, o.currency, locale)}</td>
                <td className="text-xs text-muted-foreground">{o.provider}</td>
                <td><Badge variant={o.status === "PAID" ? "success" : "outline"}>{t.checkout.statuses[o.status]}</Badge></td>
                <td className="flex flex-wrap gap-2">
                  {o.status === "PENDING" && <Link href={`/checkout/${o.id}`} className="text-xs text-primary hover:underline">{t.checkout.retry}</Link>}
                  {o.invoice && <Link href={`/invoices/${o.invoice.id}`} className="text-xs text-primary hover:underline">{o.invoice.number}</Link>}
                  {o.status === "PAID" && o.total > 0n && !o.disputes.some((d) => d.status === "OPEN") && (
                    <ActionButton endpoint={`/api/v1/orders/${o.id}/dispute`} label={D.dispute} variant="ghost" prompt={{ key: "reason", label: D.disputeReason }} />
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </div>
  );
}
