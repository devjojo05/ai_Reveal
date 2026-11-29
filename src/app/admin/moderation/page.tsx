import Link from "next/link";
import { db } from "@/server/db";
import { getDictionary } from "@/i18n/server";
import { dateFmt, money } from "@/lib/format";
import { ActionButton } from "@/components/forms/api-form";
import { Badge } from "@/components/ui/primitives";
import { Empty, Section, Table } from "@/components/ui/kit";

export default async function AdminModeration() {
  const [{ t, locale }, reports, disputes] = await Promise.all([
    getDictionary(),
    db.report.findMany({ orderBy: [{ status: "asc" }, { createdAt: "desc" }], take: 100, include: { reporter: { select: { email: true, displayName: true } } } }),
    db.dispute.findMany({ orderBy: [{ status: "asc" }, { createdAt: "desc" }], take: 100, include: { openedBy: { select: { email: true, displayName: true } }, order: { include: { product: { select: { name: true, slug: true } } } } } }),
  ]);
  const productIds = reports.filter((r) => r.targetType === "PRODUCT").map((r) => r.targetId);
  const products = new Map((await db.product.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true, slug: true } })).map((p) => [p.id, p]));
  const A = t.adminx;
  return (
    <div>
      <Section title={A.reports}>
        {reports.length === 0 ? (
          <Empty>{A.none}</Empty>
        ) : (
          <Table head={[t.dash.date, "Cible", A.reason, t.dash.status, ""]} minWidth={860}>
            {reports.map((r) => {
              const p = products.get(r.targetId);
              return (
                <tr key={r.id}>
                  <td className="text-muted-foreground">{dateFmt(r.createdAt, locale, "short")}</td>
                  <td>{p ? <Link href={`/p/${p.slug}`} className="hover:underline">{p.name}</Link> : <span className="font-mono text-xs">{r.targetType}:{r.targetId}</span>}<span className="block text-xs text-muted-foreground">{r.reporter.email ?? r.reporter.displayName}</span></td>
                  <td>{t.product.reportReasons[r.reason as keyof typeof t.product.reportReasons] ?? r.reason}{r.details && <span className="block text-xs text-muted-foreground">{r.details}</span>}</td>
                  <td><Badge variant={r.status === "OPEN" ? "warning" : "outline"}>{r.status}</Badge>{r.resolution && <span className="block text-xs text-muted-foreground">{r.resolution}</span>}</td>
                  <td>
                    {r.status === "OPEN" && (
                      <div className="flex gap-1">
                        <ActionButton endpoint={`/api/v1/admin/reports/${r.id}`} body={{ status: "RESOLVED" }} prompt={{ key: "resolution", label: A.resolution }} label={A.resolve} />
                        <ActionButton endpoint={`/api/v1/admin/reports/${r.id}`} body={{ status: "DISMISSED" }} prompt={{ key: "resolution", label: A.resolution }} label={A.dismiss} variant="ghost" />
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Section>
      <Section title={A.disputes}>
        {disputes.length === 0 ? (
          <Empty>{A.none}</Empty>
        ) : (
          <Table head={[t.dash.date, t.dash.product, A.reason, t.dash.status, ""]} minWidth={860}>
            {disputes.map((d) => (
              <tr key={d.id}>
                <td className="text-muted-foreground">{dateFmt(d.createdAt, locale, "short")}</td>
                <td>{d.order.product.name}<span className="block text-xs text-muted-foreground">{money(d.order.total, d.order.currency, locale)} · {d.openedBy.email ?? d.openedBy.displayName}</span></td>
                <td className="max-w-72 text-sm">{d.reason}</td>
                <td><Badge variant={d.status === "OPEN" ? "warning" : "outline"}>{d.status}</Badge></td>
                <td>
                  {d.status === "OPEN" && (
                    <div className="flex gap-1">
                      <ActionButton endpoint={`/api/v1/admin/disputes/${d.id}`} body={{ decision: "refund" }} prompt={{ key: "resolution", label: A.resolution }} label={A.refundDispute} />
                      <ActionButton endpoint={`/api/v1/admin/disputes/${d.id}`} body={{ decision: "reject" }} prompt={{ key: "resolution", label: A.resolution }} label={A.rejectDispute} variant="ghost" />
                    </div>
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
