import { db } from "@/server/db";
import { getDictionary } from "@/i18n/server";
import { dateFmt, money } from "@/lib/format";
import { ActionButton } from "@/components/forms/api-form";
import { Empty, Section, Table } from "@/components/ui/kit";

export default async function AdminAffiliate() {
  const [{ t, locale }, available] = await Promise.all([
    getDictionary(),
    db.affiliateCommission.findMany({ where: { status: "AVAILABLE" }, orderBy: { availableAt: "asc" }, include: { referrer: { select: { email: true, displayName: true, wallets: { select: { address: true }, take: 1 } } } }, take: 200 }),
  ]);
  const A = t.adminx;
  return (
    <Section title={A.commissions} description={t.dash.affiliateHold}>
      {available.length === 0 ? (
        <Empty>{A.none}</Empty>
      ) : (
        <Table head={[t.dash.date, t.auth.email, t.dash.amount, "Programme", ""]}>
          {available.map((c) => (
            <tr key={c.id}>
              <td className="text-muted-foreground">{dateFmt(c.availableAt, locale, "short")}</td>
              <td>
                {c.referrer.email ?? c.referrer.displayName}
                {c.referrer.wallets[0] && <div className="break-all font-mono text-xs text-muted-foreground">{c.referrer.wallets[0].address}</div>}
              </td>
              <td className="tabular-nums">{money(c.amount, c.currency, locale)}</td>
              <td className="text-xs">{c.program}</td>
              <td><ActionButton endpoint={`/api/v1/admin/affiliate/${c.id}`} body={{ method: "SOLANA" }} prompt={{ key: "reference", label: A.reference }} label={A.markPaid} /></td>
            </tr>
          ))}
        </Table>
      )}
    </Section>
  );
}
