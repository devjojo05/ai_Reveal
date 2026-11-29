import { db } from "@/server/db";
import { getDictionary } from "@/i18n/server";
import { dateFmt, money } from "@/lib/format";
import { ActionButton } from "@/components/forms/api-form";
import { Badge } from "@/components/ui/primitives";
import { Empty, Section, Table } from "@/components/ui/kit";

export default async function AdminPayouts() {
  const [{ t, locale }, payouts] = await Promise.all([
    getDictionary(),
    db.payoutRequest.findMany({ orderBy: [{ status: "asc" }, { createdAt: "asc" }], take: 200, include: { creator: { select: { handle: true } } } }),
  ]);
  const A = t.adminx;
  const S = t.studio;
  return (
    <Section title={A.nav.payouts}>
      {payouts.length === 0 ? (
        <Empty>{A.none}</Empty>
      ) : (
        <Table head={[t.dash.date, "Créateur", S.amount, S.method, "Destination", t.dash.status, ""]} minWidth={980}>
          {payouts.map((p) => (
            <tr key={p.id}>
              <td className="text-muted-foreground">{dateFmt(p.createdAt, locale, "short")}</td>
              <td>@{p.creator.handle}</td>
              <td className="tabular-nums">{money(p.amount, p.currency, locale)}</td>
              <td>{S.methods[p.method as keyof typeof S.methods] ?? p.method}</td>
              <td className="max-w-48 break-all font-mono text-xs">{p.destination}</td>
              <td><Badge variant={p.status === "PAID" ? "success" : p.status === "REJECTED" ? "danger" : "warning"}>{S.payoutStatuses[p.status]}</Badge>{p.reference && <span className="block font-mono text-xs text-muted-foreground">{p.reference}</span>}</td>
              <td>
                {(p.status === "REQUESTED" || p.status === "APPROVED") && (
                  <div className="flex gap-1">
                    <ActionButton endpoint={`/api/v1/admin/payouts/${p.id}`} body={{ action: "pay" }} prompt={{ key: "reference", label: A.reference }} label={A.pay} variant="default" />
                    <ActionButton endpoint={`/api/v1/admin/payouts/${p.id}`} body={{ action: "reject" }} prompt={{ key: "note", label: A.reason }} label={A.reject} variant="ghost" />
                  </div>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </Section>
  );
}
