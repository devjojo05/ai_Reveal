import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/server/auth/current";
import { getDictionary } from "@/i18n/server";
import { userDetail } from "@/server/admin/insights";
import { hasPermission } from "@/lib/rbac";
import { dateFmt, money } from "@/lib/format";
import { ActionButton } from "@/components/forms/api-form";
import { Badge } from "@/components/ui/primitives";
import { Empty, PageHeader, Section, Stat, StatGrid } from "@/components/ui/kit";

export default async function AdminUser({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requirePermission("admin.users.manage", `/admin/users/${id}`);
  const [{ t, locale }, d] = await Promise.all([getDictionary(), userDetail(id)]);
  if (!d) notFound();
  const { user: u, orders, sessions, actions, entitlements } = d;
  const L = (fr: string, en: string) => (locale === "en" ? en : fr);
  const A = t.adminx;
  const canGrant = hasPermission(me.roles, "admin.roles.grant");
  const paid = orders.filter((o) => o.status === "PAID");

  return (
    <div>
      <PageHeader
        title={u.displayName}
        subtitle={u.wallets.map((w) => w.address).join(" · ") || u.email || u.id}
        badge={<Badge variant={u.status === "ACTIVE" ? "success" : "danger"}>{u.status}</Badge>}
        actions={
          <div className="flex flex-wrap gap-2">
            {u.id !== me.id && u.status === "ACTIVE" && <ActionButton endpoint={`/api/v1/admin/users/${u.id}`} method="PATCH" body={{ status: "SUSPENDED" }} prompt={{ key: "reason", label: A.reason }} label={A.suspend} variant="danger" />}
            {u.status === "SUSPENDED" && <ActionButton endpoint={`/api/v1/admin/users/${u.id}`} method="PATCH" body={{ status: "ACTIVE" }} label={A.reactivate} />}
            {canGrant && u.status === "ACTIVE" && !u.roles.some((r) => r.role === "ADMIN") && <ActionButton endpoint={`/api/v1/admin/users/${u.id}`} method="PATCH" body={{ role: "ADMIN", grant: true }} label={`${A.grant} ADMIN`} confirmText={`${A.grant} ADMIN ?`} />}
            {canGrant && u.roles.some((r) => r.role === "ADMIN") && u.id !== me.id && <ActionButton endpoint={`/api/v1/admin/users/${u.id}`} method="PATCH" body={{ role: "ADMIN", grant: false }} label={`${A.revokeRole} ADMIN`} />}
          </div>
        }
      />
      <StatGrid>
        <Stat label={L("Inscrit le", "Joined")} value={dateFmt(u.createdAt, locale, "short")} hint={u.roles.map((r) => r.role).join(", ")} />
        <Stat label={L("Achats payés", "Paid purchases")} value={paid.length} hint={`${entitlements} ${L("accès actifs", "active accesses")}`} />
        <Stat label={L("Produits publiés", "Products")} value={u.creator?.products.length ?? 0} hint={u.creator ? `@${u.creator.handle}` : L("pas créateur", "not a creator")} />
        <Stat label={L("Filleuls", "Referrals")} value={u._count.referrals} hint={u.referralCode ? `${L("code", "code")} ${u.referralCode.code} · ${u.referralCode.clicks} ${L("clics", "clicks")}` : undefined} />
      </StatGrid>

      {u.creator && (
        <Section title={L("Ses produits", "Their products")}>
          {u.creator.products.length === 0 ? <Empty>{A.none}</Empty> : (
            <ul className="flex flex-col divide-y border-y text-sm">
              {u.creator.products.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                  <Link href={`/admin/products/${p.id}`} className="hover:underline">{p.name}</Link>
                  <span className="flex items-center gap-2"><span className="text-xs text-muted-foreground">{p.salesCount} {t.studio.sales.toLowerCase()}</span><Badge variant={p.status === "PUBLISHED" ? "success" : "outline"}>{t.studio.statuses[p.status]}</Badge></span>
                </li>
              ))}
            </ul>
          )}
          {!u.creator.payoutWallet && <p className="mt-2 text-xs font-medium">{L("Pas de wallet de réception : ses offres payantes ne peuvent pas être achetées.", "No payout wallet: their paid plans can't be bought.")}</p>}
        </Section>
      )}

      <Section title={L("Derniers achats", "Latest purchases")}>
        {orders.length === 0 ? <Empty>{A.none}</Empty> : (
          <ul className="flex flex-col divide-y border-y text-sm">
            {orders.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="text-muted-foreground">{dateFmt(o.createdAt, locale, "short")}</span>
                <span className="flex-1">{o.product.name}</span>
                <span className="tabular-nums">{money(o.total, o.currency, locale)}</span>
                <Badge variant={o.status === "PAID" ? "success" : "outline"}>{o.status}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {u.programApplications.length > 0 && (
        <Section title={L("Programme créateur", "Creator program")}>
          <ul className="flex flex-col gap-1 text-sm">
            {u.programApplications.map((a) => (
              <li key={a.id}>{t.adminx.program.tracks[a.track]} · <Badge variant="outline">{t.adminx.program.statuses[a.status]}</Badge>{a.benefitsUntil && <span className="ml-2 text-xs text-muted-foreground">{t.adminx.program.until} {dateFmt(a.benefitsUntil, locale, "short")}</span>}</li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={L("Activité récente", "Recent activity")}>
        <p className="mb-3 text-xs text-muted-foreground">{sessions.length ? `${L("Dernière connexion", "Last seen")} : ${dateFmt(sessions[0]!.lastSeenAt, locale, "short")} · ${sessions.length} ${L("session(s) ouverte(s)", "open session(s)")}` : L("Aucune session ouverte.", "No open session.")}</p>
        {actions.length === 0 ? <Empty>{A.none}</Empty> : (
          <ul className="flex flex-col gap-1 font-mono text-xs">
            {actions.map((a, i) => <li key={i}><span className="text-muted-foreground">{dateFmt(a.createdAt, locale, "short")}</span> {a.action}{a.actorId && a.actorId !== u.id ? ` (${L("par un admin", "by an admin")})` : ""}</li>)}
          </ul>
        )}
      </Section>
    </div>
  );
}
