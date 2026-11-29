import Link from "next/link";
import { requirePermission } from "@/server/auth/current";
import { getDictionary } from "@/i18n/server";
import { db } from "@/server/db";
import { getAllSettings } from "@/server/settings";
import { listApplications, programSettings } from "@/server/program/program";
import { hasPermission } from "@/lib/rbac";
import { dateFmt } from "@/lib/format";
import { ActionButton, ApiForm } from "@/components/forms/api-form";
import { Empty, PageHeader, Section, Stat, StatGrid, Table } from "@/components/ui/kit";
import { Badge, Input } from "@/components/ui/primitives";

const STATUSES = ["PENDING", "ACCEPTED", "REJECTED", "WITHDRAWN"] as const;
type Status = (typeof STATUSES)[number];

export default async function AdminProgram({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const user = await requirePermission("admin.access", "/admin/program");
  const sp = await searchParams;
  const status: Status = (STATUSES as readonly string[]).includes(sp.status ?? "") ? (sp.status as Status) : "PENDING";
  const [{ t, locale }, settings, overview, applications, ambassadors, pending] = await Promise.all([
    getDictionary(),
    getAllSettings(),
    programSettings(),
    listApplications(status),
    db.programApplication.count({ where: { track: "AMBASSADOR", status: "ACCEPTED" } }),
    db.programApplication.count({ where: { status: "PENDING" } }),
  ]);
  const P = t.adminx.program;
  const canWrite = hasPermission(user.roles, "admin.settings.write");
  const numeric = [
    ["program.founder_slots", P.slots],
    ["program.founder_commission_bps", P.founderBps],
    ["program.founder_months", P.founderMonths],
    ["program.ambassador_bps", P.ambassadorBps],
    ["program.ambassador_months", P.ambassadorMonths],
    ["program.referral_discount_bps", P.buyerDiscount],
  ] as const;

  return (
    <div>
      <PageHeader title={P.title} subtitle={P.intro} />
      <StatGrid>
        <Stat label={P.founders} value={`${overview.founder.taken} / ${overview.founder.slots}`} />
        <Stat label={P.ambassadors} value={ambassadors} />
        <Stat label={P.pendingCount} value={pending} tone={pending ? "danger" : undefined} />
      </StatGrid>

      <Section title={P.statuses[status]}>
        <nav className="mb-4 flex flex-wrap gap-2 text-sm">
          {STATUSES.map((s) => (
            <Link key={s} href={`/admin/program?status=${s}`} className={`border px-3 py-1 ${s === status ? "border-foreground bg-foreground text-background" : "border-foreground hover:bg-muted"}`}>
              {P.statuses[s]}
            </Link>
          ))}
        </nav>
        {applications.length === 0 ? (
          <Empty>{t.adminx.none}</Empty>
        ) : (
          <Table head={[t.dash.date, P.candidate, P.links, P.message, ""]} minWidth={980}>
            {applications.map((a) => (
              <tr key={a.id} className="align-top">
                <td className="whitespace-nowrap text-muted-foreground">
                  {dateFmt(a.createdAt, locale, "short")}
                  <div className="mt-1"><Badge variant="outline">{P.tracks[a.track]}</Badge></div>
                </td>
                <td className="text-sm">
                  <div className="font-medium">{a.user.displayName}</div>
                  {a.user.wallets[0] && <div className="font-mono text-xs text-muted-foreground">{a.user.wallets[0].address.slice(0, 6)}…{a.user.wallets[0].address.slice(-6)}</div>}
                  {a.user.email && <div className="text-xs text-muted-foreground">{a.user.email}</div>}
                  {a.user.creator && <div className="text-xs">@{a.user.creator.handle} · {a.user.creator._count.products} {P.products}</div>}
                  <div className="text-xs text-muted-foreground">{a.user._count.referrals} {P.referrals}</div>
                </td>
                <td className="max-w-56 text-xs">
                  <ul className="flex flex-col gap-1">
                    {a.links.map((l) => (
                      <li key={l} className="break-all">
                        <a href={l} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2">{l}</a>
                      </li>
                    ))}
                  </ul>
                  {a.audience != null && <p className="mt-2">{P.audience} : {a.audience.toLocaleString(locale)} <span className="text-muted-foreground">({P.declared})</span></p>}
                  <p className="mt-1">{P.languages} : {a.languages.join(", ")}</p>
                </td>
                <td className="max-w-md whitespace-pre-line text-xs">
                  {a.message}
                  {a.reviewNote && <p className="mt-2 text-muted-foreground">{t.adminx.reason} : {a.reviewNote}</p>}
                  {a.benefitsUntil && <p className="mt-2 font-medium">{P.until} {dateFmt(a.benefitsUntil, locale, "short")}</p>}
                </td>
                <td className="whitespace-nowrap">
                  {a.status === "PENDING" && (
                    <div className="flex flex-col gap-2">
                      <ActionButton endpoint={`/api/v1/admin/program/${a.id}`} body={{ decision: "ACCEPT" }} label={P.accept} variant="default" />
                      <ActionButton endpoint={`/api/v1/admin/program/${a.id}`} body={{ decision: "REJECT" }} prompt={{ key: "note", label: P.rejectNote }} label={P.reject} variant="danger" />
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      {canWrite && (
        <Section title={P.settings}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {numeric.map(([key, label]) => (
              <ApiForm key={key} endpoint="/api/v1/admin/settings" method="PATCH" extra={{ key }} submitLabel={t.common.save} successText={t.admin.saved} className="flex flex-col gap-2">
                <label className="flex flex-col gap-1.5 text-sm">
                  {label}
                  <Input name="value" type="number" data-type="int" defaultValue={settings[key]} />
                </label>
              </ApiForm>
            ))}
            <ApiForm endpoint="/api/v1/admin/settings" method="PATCH" extra={{ key: "program.enabled" }} submitLabel={t.common.save} successText={t.admin.saved} className="flex flex-col gap-2">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="value" defaultChecked={settings["program.enabled"]} className="size-4 accent-[var(--primary)]" />
                {P.enabled}
              </label>
            </ApiForm>
          </div>
        </Section>
      )}
    </div>
  );
}
