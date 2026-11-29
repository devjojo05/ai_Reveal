import Link from "next/link";
import { db } from "@/server/db";
import { getDictionary } from "@/i18n/server";
import { dateFmt } from "@/lib/format";
import { ActionButton } from "@/components/forms/api-form";
import { Badge } from "@/components/ui/primitives";
import { Empty, Section, Table } from "@/components/ui/kit";

export default async function AdminProducts() {
  const [{ t, locale }, pending, all] = await Promise.all([
    getDictionary(),
    db.product.findMany({ where: { status: "PENDING_REVIEW" }, orderBy: { updatedAt: "asc" }, include: { creator: { select: { handle: true } }, plans: { select: { id: true } }, activeVersion: { include: { connector: { select: { kind: true, baseUrl: true } } } } } }),
    db.product.findMany({ where: { status: { not: "PENDING_REVIEW" } }, orderBy: { updatedAt: "desc" }, take: 100, include: { creator: { select: { handle: true } } } }),
  ]);
  const A = t.adminx;
  const S = t.studio;
  return (
    <div>
      <Section title={`${A.queue} (${pending.length})`}>
        {pending.length === 0 ? (
          <Empty>{A.none}</Empty>
        ) : (
          <ul className="flex flex-col divide-y">
            {pending.map((p) => (
              <li key={p.id} className="flex flex-col gap-2 py-4 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <Link href={`/admin/products/${p.id}`} className="font-medium hover:underline">{p.name}</Link>
                  <p className="text-xs text-muted-foreground">@{p.creator.handle} · {t.market.types[p.type]} · {p.plans.length} {S.plans.toLowerCase()} · {p.activeVersion?.connector?.kind ?? "—"} {p.activeVersion?.connector?.baseUrl ?? ""}</p>
                  <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{p.tagline}</p>
                  {(p.reviewChecks as { name: string; status: string; detail: string }[]).length > 0 && (
                    <ul className="mt-2 flex flex-col gap-0.5 text-xs">
                      {(p.reviewChecks as { name: string; status: string; detail: string }[]).map((c, i) => (
                        <li key={i} className={c.status === "failed" || c.status === "skipped" ? "font-semibold" : "text-muted-foreground"}>
                          <span className="font-mono">{c.name}</span> · {c.status} — {c.detail}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="flex gap-1">
                  <ActionButton endpoint={`/api/v1/admin/products/${p.id}`} body={{ decision: "approve" }} label={A.approve} variant="default" />
                  <ActionButton endpoint={`/api/v1/admin/products/${p.id}`} body={{ decision: "reject" }} prompt={{ key: "reason", label: A.reason }} label={A.reject} variant="outline" />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={A.allProducts}>
        <Table head={[S.name, S.statuses.PUBLISHED, t.studio.sales, t.dash.date, ""]} minWidth={760}>
          {all.map((p) => (
            <tr key={p.id}>
              <td><Link href={`/admin/products/${p.id}`} className="hover:underline">{p.name}</Link> <span className="text-xs text-muted-foreground">@{p.creator.handle}</span> {p.isDemo && <Badge variant="warning">{t.market.demo}</Badge>}</td>
              <td><Badge variant={p.status === "PUBLISHED" ? "success" : "outline"}>{S.statuses[p.status]}</Badge></td>
              <td className="tabular-nums">{p.salesCount}</td>
              <td className="text-muted-foreground">{dateFmt(p.updatedAt, locale, "short")}</td>
              <td>
                <div className="flex flex-wrap gap-1">
                  {p.status === "PUBLISHED" && <ActionButton endpoint={`/api/v1/admin/products/${p.id}`} body={{ decision: "suspend" }} prompt={{ key: "reason", label: A.reason }} label={A.suspendProduct} variant="ghost" />}
                  {p.status === "PUBLISHED" && (p.featuredUntil && p.featuredUntil > new Date()
                    ? <ActionButton endpoint={`/api/v1/admin/products/${p.id}`} body={{ decision: "unfeature" }} label={A.unfeature} variant="ghost" />
                    : <ActionButton endpoint={`/api/v1/admin/products/${p.id}`} body={{ decision: "feature" }} label={A.feature} variant="ghost" />)}
                  {p.status === "SUSPENDED" && <ActionButton endpoint={`/api/v1/admin/products/${p.id}`} body={{ decision: "reinstate" }} label={locale === "en" ? "Put back online" : "Remettre en ligne"} variant="ghost" />}
                  {p.status === "SUSPENDED" && <ActionButton endpoint={`/api/v1/admin/products/${p.id}`} body={{ decision: "reject" }} prompt={{ key: "reason", label: A.reason }} label={A.reject} variant="ghost" />}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      </Section>
    </div>
  );
}
