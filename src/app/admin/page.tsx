import { requirePermission } from "@/server/auth/current";
import { getAllSettings } from "@/server/settings";
import { todo } from "@/server/admin/insights";
import Link from "next/link";
import { platformStats } from "@/server/admin/admin";
import { smtpConfigured } from "@/server/env";
import { solanaConfig, solanaConfigured } from "@/server/payments/solana";
import { workerStatus } from "@/server/worker-status";
import { getDictionary } from "@/i18n/server";
import { hasPermission } from "@/lib/rbac";
import { money } from "@/lib/format";
import { ApiForm } from "@/components/forms/api-form";
import { Badge, Input } from "@/components/ui/primitives";
import { PageHeader, Section, Stat, StatGrid } from "@/components/ui/kit";
import { SettingsForm } from "./settings-form";

export default async function AdminPage() {
  const user = await requirePermission("admin.access", "/admin");
  const [{ t, locale }, settings, s, worker] = await Promise.all([getDictionary(), getAllSettings(), platformStats(30), workerStatus()]);
  const work = await todo();
  const L = (fr: string, en: string) => (locale === "en" ? en : fr);
  const tasks = [
    [work.packages, L("versions d'IA à décider", "AI versions to decide"), "/admin/packages"],
    [work.products, L("produits à valider", "products to approve"), "/admin/products"],
    [work.program, L("candidatures au programme", "program applications"), "/admin/program"],
    [work.payouts, L("retraits à verser", "payouts to send"), "/admin/payouts"],
    [work.commissions, L("commissions d'affiliation à verser", "affiliate commissions to pay"), "/admin/affiliate"],
    [work.reports, L("signalements", "reports"), "/admin/moderation"],
    [work.disputes, L("litiges", "disputes"), "/admin/moderation"],
    [work.toVerify, L("IA publiées à vérifier par l'équipe (badge orange)", "published AIs to verify by the team (orange badge)"), "/admin/verify"],
    [work.stuck, L("produits bloqués sans version (envoi interrompu)", "products stuck without a version (upload stopped)"), "/admin/products"],
  ] as const;
  const open = tasks.filter(([n]) => n > 0);
  const A = t.adminx;
  const canWrite = hasPermission(user.roles, "admin.settings.write");
  const commission = s.platformAccounts.filter((a) => a.code.startsWith("platform:commission:"));
  const integrations: [string, boolean, string?][] = [
    ["SMTP (e-mails)", smtpConfigured()],
    [`Solana (${solanaConfig().cluster})`, solanaConfigured()],
  ];
  const workerLabel = worker.state === "ok" ? A.workerOk : worker.state === "stale" ? A.workerStale : A.workerNever;
  const extraSettings = [
    ["affiliate.platform_bps", "Affiliation plateforme (bps, 100 = 1 %)"],
    ["affiliate.hold_days", "Délai de libération des commissions (jours)"],
    ["playground.daily_runs", "Essais gratuits / jour / produit"],
    ["payouts.minimum", "Retrait minimum (unités de devise)"],
    ["refunds.window_days", "Fenêtre de remboursement (jours)"],
  ] as const;

  return (
    <div>
      <PageHeader title={t.admin.title} badge={<Badge variant={s.ledgerBalanced ? "success" : "danger"}>{s.ledgerBalanced ? A.ledgerOk : A.ledgerKo}</Badge>} />
      <Section title={L("À traiter maintenant", "To do now")}>
        {open.length === 0 ? (
          <p className="text-sm text-muted-foreground">{L("Rien à traiter. Tout est à jour.", "Nothing to do. Everything is up to date.")}</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {open.map(([n, label, href]) => (
              <li key={label}>
                <Link href={href} className="flex items-center gap-3 rounded-md border border-foreground px-3 py-2 text-sm hover:bg-muted">
                  <span className="text-xl font-semibold tabular-nums">{n}</span>
                  <span>{label}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <StatGrid>
        <Stat label={A.users} value={s.users} hint={`${A.creators} : ${s.creators}`} />
        <Stat label={A.pending} value={s.pending} tone={s.pending ? "danger" : undefined} />
        <Stat label={A.gmv} value={s.gmv.map((g) => money(g.total, g.currency, locale)).join(" · ") || "—"} hint={s.gmv.map((g) => `${g.count} ${t.studio.sales.toLowerCase()}`).join(" · ")} />
        <Stat label={A.platformRevenue} value={commission.map((a) => money(a.balance, a.currency, locale)).join(" · ") || "—"} />
        <Stat label={A.openReports} value={s.openReports} />
        <Stat label={A.openDisputes} value={s.openDisputes} />
        <Stat label={A.payoutsPending} value={s.payoutsPending} />
        <Stat label={A.providerCost} value={money(s.providerCostMicros, "USDC", locale)} hint={`${t.studio.runs} : ${s.usage.OK ?? 0} · ${t.studio.errors} : ${s.usage.ERROR ?? 0}`} />
      </StatGrid>

      <Section title={A.integrations}>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {integrations.map(([name, ok, hint]) => (
            <li key={name} className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
              <span>{name}{hint && ok ? <span className="ml-1 text-xs text-muted-foreground">({hint})</span> : null}</span>
              <Badge variant={ok ? "success" : "warning"}>{ok ? A.configured : t.common.configRequired}</Badge>
            </li>
          ))}
          <li className={`flex items-center justify-between rounded-md border px-3 py-2 text-sm ${worker.state === "ok" ? "" : "border-dashed border-foreground"}`}>
            <span>
              {A.worker}
              {worker.lastRunAt && <span className="ml-1 text-xs text-muted-foreground">({new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(worker.lastRunAt)})</span>}
              {worker.failures.length > 0 && <span className="block text-xs text-muted-foreground">{A.workerFailures} : {worker.failures.join(", ")}</span>}
            </span>
            <Badge variant={worker.state === "ok" ? "success" : "warning"}>{workerLabel}</Badge>
          </li>
        </ul>
        {worker.state !== "ok" && <p className="mt-3 text-xs text-muted-foreground">{A.workerHint}</p>}
      </Section>

      <Section title={t.admin.settings} description={canWrite ? undefined : t.admin.onlySuperAdmin}>
        <SettingsForm initial={{ "commission.standard_bps": settings["commission.standard_bps"], "signup.enabled": settings["signup.enabled"] }} canWrite={canWrite} />
        {canWrite && (
          <div className="mt-6 grid gap-4 border-t pt-6 sm:grid-cols-2 lg:grid-cols-3">
            {extraSettings.map(([key, label]) => (
              <ApiForm key={key} endpoint="/api/v1/admin/settings" method="PATCH" extra={{ key }} submitLabel={t.common.save} successText={t.admin.saved} className="flex flex-col gap-2">
                <label className="flex flex-col gap-1.5 text-sm">
                  {label}
                  <Input name="value" type="number" data-type="int" defaultValue={settings[key]} />
                </label>
              </ApiForm>
            ))}
            <ApiForm endpoint="/api/v1/admin/settings" method="PATCH" extra={{ key: "products.require_review" }} submitLabel={t.common.save} successText={t.admin.saved} className="flex flex-col gap-2">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="value" defaultChecked={settings["products.require_review"]} className="size-4 accent-[var(--primary)]" />
                Validation des publications par l&apos;équipe
              </label>
            </ApiForm>
          </div>
        )}
      </Section>
    </div>
  );
}
