import Link from "next/link";
import { db } from "@/server/db";
import { getDictionary } from "@/i18n/server";
import { dateTimeFmt, money } from "@/lib/format";
import { ActionButton } from "@/components/forms/api-form";
import { Badge } from "@/components/ui/primitives";
import { Section, Table } from "@/components/ui/kit";

export default async function AdminOrders() {
  const [{ t, locale }, orders] = await Promise.all([
    getDictionary(),
    db.order.findMany({
      where: { status: { in: ["PAID", "REFUNDED", "PENDING"] } },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: { buyer: { select: { email: true, displayName: true } }, product: { select: { name: true, slug: true } }, creator: { select: { handle: true } }, invoice: { select: { id: true, number: true } } },
    }),
  ]);
  const A = t.adminx;
  return (
    <Section title={A.nav.orders}>
      <Table head={[t.dash.date, t.dash.product, t.auth.email, t.dash.amount, t.dash.payment, t.dash.status, ""]} minWidth={1000}>
        {orders.map((o) => (
          <tr key={o.id}>
            <td className="tabular-nums text-muted-foreground">{dateTimeFmt(o.paidAt ?? o.createdAt, locale)}</td>
            <td><Link href={`/p/${o.product.slug}`} className="hover:underline">{o.product.name}</Link> <span className="text-xs text-muted-foreground">@{o.creator.handle}</span></td>
            <td className="break-all text-xs">{o.buyer.email ?? o.buyer.displayName}</td>
            <td className="tabular-nums">{money(o.total, o.currency, locale)}{o.paymentFee > 0n && <span className="block text-xs text-muted-foreground">frais {money(o.paymentFee, o.currency, locale)}</span>}</td>
            <td className="text-xs">{o.provider}{o.providerRef && <span className="block max-w-40 truncate font-mono text-muted-foreground">{o.providerRef}</span>}</td>
            <td><Badge variant={o.status === "PAID" ? "success" : "outline"}>{t.checkout.statuses[o.status]}</Badge></td>
            <td>
              <div className="flex flex-wrap gap-1">
                {o.invoice && <Link href={`/invoices/${o.invoice.id}`} className="text-xs text-primary hover:underline">{o.invoice.number}</Link>}
                {o.status === "PAID" && o.total > 0n && (
                  o.provider === "SOLANA" ? (
                    <ActionButton endpoint={`/api/v1/admin/orders/${o.id}/refund`} body={{ reason: "Remboursement administrateur" }} prompt={{ key: "externalReference", label: A.externalRef }} label={A.refund} variant="ghost" />
                  ) : (
                    <ActionButton endpoint={`/api/v1/admin/orders/${o.id}/refund`} prompt={{ key: "reason", label: A.refundReason }} label={A.refund} variant="ghost" confirmText={`${A.refund} ${money(o.total, o.currency, locale)} ?`} />
                  )
                )}
              </div>
            </td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}
