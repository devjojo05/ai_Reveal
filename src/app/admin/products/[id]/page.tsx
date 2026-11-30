import Link from "next/link";
import { notFound } from "next/navigation";
import { getDictionary } from "@/i18n/server";
import { productDetail } from "@/server/admin/insights";
import { bytesFmt, dateFmt, money } from "@/lib/format";
import { ActionButton } from "@/components/forms/api-form";
import { VerificationBadge } from "@/components/verification-badge";
import { Alert, Badge } from "@/components/ui/primitives";
import { Empty, PageHeader, Section, Stat, StatGrid } from "@/components/ui/kit";

export default async function AdminProduct({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [{ t, locale }, d] = await Promise.all([getDictionary(), productDetail(id)]);
  if (!d) notFound();
  const { product: p, revenue, reports, installs, diagnosis } = d;
  const L = (fr: string, en: string) => (locale === "en" ? en : fr);
  const A = t.adminx;
  const featured = p.featuredUntil && p.featuredUntil > new Date();

  return (
    <div>
      <PageHeader
        title={p.name}
        subtitle={`@${p.creator.handle} · ${p.slug}`}
        badge={<Badge variant={p.status === "PUBLISHED" ? "success" : "outline"}>{t.studio.statuses[p.status]}</Badge>}
        actions={
          <div className="flex flex-wrap gap-2">
            {p.status === "PUBLISHED" && <Link href={`/p/${p.slug}`} className="text-sm underline underline-offset-4">{L("Voir la fiche publique", "View public page")}</Link>}
            {p.status === "PUBLISHED" && <ActionButton endpoint={`/api/v1/admin/products/${p.id}`} body={{ decision: "suspend" }} prompt={{ key: "reason", label: A.reason }} label={A.suspendProduct} variant="danger" />}
            {p.status === "PUBLISHED" && <ActionButton endpoint={`/api/v1/admin/products/${p.id}`} body={{ decision: featured ? "unfeature" : "feature" }} label={featured ? A.unfeature : A.feature} />}
            {p.status === "PENDING_REVIEW" && <ActionButton endpoint={`/api/v1/admin/products/${p.id}`} body={{ decision: "approve" }} label={A.approve} variant="default" />}
            {p.status === "SUSPENDED" && p.activeVersionId && <ActionButton endpoint={`/api/v1/admin/products/${p.id}`} body={{ decision: "reinstate" }} label={L("Remettre en ligne", "Put back online")} variant="default" />}
            {(p.status === "PENDING_REVIEW" || p.status === "SUSPENDED") && <ActionButton endpoint={`/api/v1/admin/products/${p.id}`} body={{ decision: "reject" }} prompt={{ key: "reason", label: A.reason }} label={A.reject} />}
          </div>
        }
      />

      <Alert tone={diagnosis.tone === "ok" ? "success" : diagnosis.tone === "wait" ? "warning" : "danger"} className="mb-6">
        <span className="font-medium">{L("Pourquoi cet état ?", "Why this state?")}</span> {L(diagnosis.fr, diagnosis.en)}
      </Alert>

      <StatGrid>
        <Stat label={L("Ventes", "Sales")} value={p.salesCount} hint={revenue.map((r) => money(r._sum.total ?? 0n, r.currency, locale)).join(" · ") || undefined} />
        <Stat label={L("Accès actifs", "Active accesses")} value={installs} />
        <Stat label={L("Signalements ouverts", "Open reports")} value={reports.length} tone={reports.length ? "danger" : undefined} />
        <Stat label={L("Créé le", "Created")} value={dateFmt(p.createdAt, locale, "short")} />
      </StatGrid>

      <Section title={L("Versions", "Versions")}>
        {p.versions.length === 0 ? <Empty>{L("Aucune version reçue.", "No version received.")}</Empty> : (
          <ul className="flex flex-col divide-y border-y text-sm">
            {p.versions.map((v) => (
              <li key={v.id} className="flex flex-col gap-1 py-2">
                <div className="flex flex-wrap items-center gap-3">
                  <span className={`font-mono ${v.id === p.activeVersionId ? "font-semibold" : ""}`}>v{v.version}{v.id === p.activeVersionId ? ` · ${L("active", "active")}` : ""}</span>
                  {v.package && <Badge variant="outline">{v.package.status}</Badge>}
                  {v.id === p.activeVersionId && p.status === "PUBLISHED" && (!v.package || v.package.status === "APPROVED") && <VerificationBadge level={v.manualVerifiedAt ? "manual" : "auto"} labels={{ auto: t.site.verifiedAuto, manual: t.site.verifiedManual }} />}
                  {v.id === p.activeVersionId && p.status === "PUBLISHED" && (!v.package || v.package.status === "APPROVED") && (
                    v.manualVerifiedAt
                      ? <ActionButton endpoint={`/api/v1/admin/versions/${v.id}`} body={{ verified: false }} label={t.adminx.pkg.unverify} confirmText={L("Retirer la coche bleue ? L'IA repasse en badge orange.", "Remove the blue check? The AI goes back to the orange badge.")} />
                      : <ActionButton endpoint={`/api/v1/admin/versions/${v.id}`} body={{ verified: true }} label={L("Vérifier manuellement", "Verify manually")} variant="default" confirmText={t.adminx.pkg.verifyConfirm} />
                  )}
                  {v.package && <span className="text-xs text-muted-foreground">{bytesFmt(v.package.files.reduce((n, f) => n + Number(f.size), 0))}</span>}
                  <span className="text-xs text-muted-foreground">{dateFmt(v.createdAt, locale, "short")}</span>
                </div>
                {v.package?.reviewNote && <p className="text-xs text-muted-foreground">{v.package.reviewNote}</p>}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted-foreground"><Link href="/admin/packages" className="underline underline-offset-4">{L("Détail des contrôles dans IA locales", "Check details in Local AI")}</Link></p>
      </Section>

      <Section title={L("Offres", "Plans")}>
        {p.plans.length === 0 ? <Empty>{A.none}</Empty> : (
          <ul className="flex flex-col gap-1 text-sm">
            {p.plans.map((pl, i) => <li key={i} className={pl.active ? "" : "text-muted-foreground line-through"}>{pl.name} · {pl.kind} · {money(pl.priceAmount, pl.currency, locale)}</li>)}
          </ul>
        )}
        {!p.creator.payoutWallet && p.plans.some((x) => x.kind !== "FREE") && <p className="mt-2 text-xs font-medium">{L("Le créateur n'a pas de wallet de réception.", "The creator has no payout wallet.")}</p>}
        <p className="mt-3 text-xs"><Link href={`/admin/users/${p.creator.userId}`} className="underline underline-offset-4">{L("Fiche du créateur", "Creator's profile")}</Link></p>
      </Section>

      {reports.length > 0 && (
        <Section title={L("Signalements", "Reports")}>
          <ul className="flex flex-col gap-1 text-sm">{reports.map((r, i) => <li key={i}>{dateFmt(r.createdAt, locale, "short")} · {r.reason}</li>)}</ul>
          <p className="mt-2 text-xs"><Link href="/admin/moderation" className="underline underline-offset-4">{L("Traiter dans Signalements et litiges", "Handle in Reports & disputes")}</Link></p>
        </Section>
      )}
    </div>
  );
}
