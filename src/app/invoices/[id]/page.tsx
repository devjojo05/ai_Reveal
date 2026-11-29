import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requireUser } from "@/server/auth/current";
import { hasPermission } from "@/lib/rbac";
import { getDictionary } from "@/i18n/server";
import { dateFmt, money } from "@/lib/format";
import { brand } from "@/config/brand";
import { Container } from "@/components/ui/kit";

export const metadata = { title: "Facture", robots: { index: false } };

interface Line { label: string; quantity: number; unitAmount: string; amount: string }
interface Parties { marketplace: string; seller: { name: string; store: string }; buyer: { name: string; email: string }; paymentMethod: string; paymentReference: string | null }

/** Facture imprimable (Ctrl+P → PDF). Visible par l'acheteur, le vendeur et l'administration. */
export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser(`/invoices/${id}`);
  const invoice = await db.invoice.findUnique({ where: { id }, include: { order: { include: { creator: true } } } });
  if (!invoice) notFound();
  const allowed = invoice.userId === user.id || invoice.order.creator.userId === user.id || hasPermission(user.roles, "admin.access");
  if (!allowed) notFound();
  const { t, locale } = await getDictionary();
  const lines = invoice.lines as unknown as Line[];
  const parties = invoice.parties as unknown as Parties;

  return (
    <Container size="md">
      <article className="rounded-lg border bg-card p-8 print:border-0 print:p-0">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-lg font-semibold">{brand.name}</p>
            <p className="text-sm text-muted-foreground">{parties.seller.name} ({parties.seller.store})</p>
          </div>
          <div className="text-right">
            <p className="text-sm text-muted-foreground">{t.dash.invoice}</p>
            <p className="font-mono font-semibold">{invoice.number}</p>
            <p className="text-sm text-muted-foreground">{dateFmt(invoice.issuedAt, locale, "long")}</p>
          </div>
        </header>
        <div className="mt-8 text-sm">
          <p className="text-muted-foreground">→</p>
          <p className="font-medium">{parties.buyer.name}</p>
          <p className="text-muted-foreground">{parties.buyer.email}</p>
        </div>
        <table className="mt-8 w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b"><th className="py-2">{t.dash.product}</th><th className="py-2 text-right">Qté</th><th className="py-2 text-right">{t.dash.amount}</th></tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className="border-b">
                <td className="py-2">{l.label}</td>
                <td className="py-2 text-right tabular-nums">{l.quantity}</td>
                <td className="py-2 text-right tabular-nums">{money(l.amount, invoice.currency, locale)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td className="pt-4 font-semibold" colSpan={2}>{t.checkout.total}</td><td className="pt-4 text-right font-semibold tabular-nums">{money(invoice.total, invoice.currency, locale)}</td></tr>
          </tfoot>
        </table>
        <p className="mt-8 text-xs text-muted-foreground">
          {t.dash.payment} : {parties.paymentMethod}{parties.paymentReference ? ` · ${parties.paymentReference}` : ""}
        </p>
        <p className="mt-2 text-xs text-muted-foreground">{t.legal.draft}</p>
      </article>
    </Container>
  );
}
