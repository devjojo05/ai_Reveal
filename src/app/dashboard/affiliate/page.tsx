import { requireUser } from "@/server/auth/current";
import { affiliateSummary } from "@/server/affiliate/affiliate";
import { env } from "@/server/env";
import { getDictionary } from "@/i18n/server";
import { dateFmt, money } from "@/lib/format";
import { CopyButton } from "@/components/forms/api-form";
import { Badge } from "@/components/ui/primitives";
import { Empty, Section, Stat, StatGrid, Table } from "@/components/ui/kit";

export const metadata = { title: "Affiliation" };

export default async function AffiliatePage() {
  const user = await requireUser("/dashboard/affiliate");
  const [{ t, locale }, s] = await Promise.all([getDictionary(), affiliateSummary(user.id)]);
  const D = t.dash;
  const link = `${env().APP_URL}/r/${s.code.code}`;
  return (
    <div>
      <p className="max-w-2xl text-sm text-muted-foreground">{D.affiliateIntro}</p>
      <Section title={D.affiliateLink}>
        <div className="flex flex-wrap items-center gap-2">
          <code className="rounded-md bg-muted px-3 py-2 font-mono text-sm">{link}</code>
          <CopyButton value={link} />
        </div>
      </Section>
      <StatGrid>
        <Stat label={D.clicks} value={s.code.clicks} />
        <Stat label={D.referrals} value={s.referrals} />
        <Stat label={D.conversions} value={s.conversions} />
        {Object.entries(s.totals).map(([cur, v]) => (
          <Stat key={cur} label={`${D.commissionStatus.AVAILABLE} (${cur})`} value={money(v.AVAILABLE ?? 0n, cur, locale)} hint={`${D.commissionStatus.PENDING} : ${money(v.PENDING ?? 0n, cur, locale)} · ${D.commissionStatus.PAID} : ${money(v.PAID ?? 0n, cur, locale)}`} />
        ))}
      </StatGrid>
      <Section title={D.commissions} description={D.affiliateHold}>
        {s.commissions.length === 0 ? (
          <Empty>—</Empty>
        ) : (
          <Table head={[D.date, D.amount, D.status, "Programme"]}>
            {s.commissions.map((c) => (
              <tr key={c.id}>
                <td className="tabular-nums text-muted-foreground">{dateFmt(c.createdAt, locale, "short")}</td>
                <td className="tabular-nums">{money(c.amount, c.currency, locale)}</td>
                <td><Badge variant={c.status === "AVAILABLE" || c.status === "PAID" ? "success" : "outline"}>{D.commissionStatus[c.status]}</Badge></td>
                <td className="text-xs text-muted-foreground">{c.program}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </div>
  );
}
