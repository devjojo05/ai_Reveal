import Link from "next/link";
import { getDictionary } from "@/i18n/server";
import { verificationQueue } from "@/server/admin/insights";
import { dateFmt } from "@/lib/format";
import { ActionButton } from "@/components/forms/api-form";
import { VerificationBadge } from "@/components/verification-badge";
import { Empty, PageHeader, Section } from "@/components/ui/kit";

export default async function AdminVerify() {
  const [{ t, locale }, q] = await Promise.all([getDictionary(), verificationQueue()]);
  const L = (fr: string, en: string) => (locale === "en" ? en : fr);
  const P = t.adminx.pkg;
  const labels = { auto: t.site.verifiedAuto, manual: t.site.verifiedManual };
  type Row = (typeof q.pending)[number];
  const row = (p: Row, manual: boolean) => (
    <li key={p.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
      <VerificationBadge level={manual ? "manual" : "auto"} labels={labels} />
      <div className="min-w-0 flex-1">
        <Link href={`/admin/products/${p.id}`} className="font-medium underline-offset-4 hover:underline">{p.name}</Link>
        <p className="text-xs text-muted-foreground">
          @{p.creator.handle} · v{p.activeVersion?.version} · {p.activeVersion?.package?.runtime ?? L("connecteur", "connector")} · {manual && p.activeVersion?.manualVerifiedAt ? L(`vérifiée le ${dateFmt(p.activeVersion.manualVerifiedAt, locale, "short")}`, `verified ${dateFmt(p.activeVersion.manualVerifiedAt, locale, "short")}`) : L(`publiée le ${dateFmt(p.activeVersion!.createdAt, locale, "short")}`, `published ${dateFmt(p.activeVersion!.createdAt, locale, "short")}`)} · {L(`${p.salesCount} vente(s)`, `${p.salesCount} sale(s)`)}
        </p>
      </div>
      <Link href={`/p/${p.slug}`} className="text-xs underline underline-offset-4">{L("Fiche publique", "Public page")}</Link>
      {manual ? (
        <ActionButton endpoint={`/api/v1/admin/versions/${p.activeVersion!.id}`} body={{ verified: false }} label={P.unverify} confirmText={L("Retirer la coche bleue ? L'IA repasse en badge orange.", "Remove the blue check? The AI goes back to the orange badge.")} />
      ) : (
        <ActionButton endpoint={`/api/v1/admin/versions/${p.activeVersion!.id}`} body={{ verified: true }} label={L("Vérifier", "Verify")} variant="default" confirmText={P.verifyConfirm} />
      )}
    </li>
  );
  return (
    <div>
      <PageHeader title={L("Vérification manuelle", "Manual verification")} />
      <p className="mb-6 max-w-3xl text-sm text-muted-foreground">
        {L(
          "Chaque IA publiée a passé la vérification automatique (badge orange). Quand vous l'avez examinée vous-même (essai dans l'app, fiche, licence, créateur), cliquez sur « Vérifier » : elle reçoit la coche bleue « Vérifiée par l'équipe ». Une nouvelle version repart en orange jusqu'à votre prochain examen.",
          "Every published AI passed the automatic verification (orange badge). Once you have reviewed it yourself (try it in the app, listing, licence, creator), click \"Verify\": it gets the blue check \"Verified by the team\". A new version goes back to orange until your next review.",
        )}
      </p>
      <Section title={L(`À examiner (${q.pending.length})`, `To review (${q.pending.length})`)}>
        {q.pending.length === 0 ? <Empty>{L("Toutes les IA publiées ont été vérifiées par l'équipe.", "Every published AI has been verified by the team.")}</Empty> : <ul className="flex flex-col divide-y border-y">{q.pending.map((p) => row(p, false))}</ul>}
      </Section>
      <Section title={L("Vérifiées récemment", "Recently verified")}>
        {q.verified.length === 0 ? <Empty>{L("Aucune pour l'instant.", "None yet.")}</Empty> : <ul className="flex flex-col divide-y border-y">{q.verified.map((p) => row(p, true))}</ul>}
      </Section>
    </div>
  );
}
