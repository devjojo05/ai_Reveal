import { requireUser } from "@/server/auth/current";
import { db } from "@/server/db";
import { usableEntitlements } from "@/server/billing/entitlements";
import { getDictionary } from "@/i18n/server";
import { format } from "@/i18n";
import { dateTimeFmt } from "@/lib/format";
import { Badge } from "@/components/ui/primitives";
import { Empty, Section, Stat, StatGrid, Table } from "@/components/ui/kit";

export const metadata = { title: "Utilisation" };

export default async function UsagePage() {
  const user = await requireUser("/dashboard/usage");
  const [{ t, locale }, events, ents] = await Promise.all([
    getDictionary(),
    db.usageEvent.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { product: { select: { name: true, id: true } } },
    }),
    db.entitlement.findMany({ where: { userId: user.id, revokedAt: null }, select: { productId: true }, distinct: ["productId"] }),
  ]);
  const D = t.dash;
  const active = (await Promise.all(ents.map((e) => usableEntitlements(user.id, e.productId)))).flat();
  const names = new Map((await db.product.findMany({ where: { id: { in: active.map((a) => a.productId) } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));

  return (
    <div>
      <StatGrid className="mt-0">
        {active.map((e) => (
          <Stat
            key={e.id}
            label={`${names.get(e.productId) ?? ""} · ${e.plan.name}`}
            value={e.quotaLimit != null ? `${e.quotaUsed} / ${e.quotaLimit}` : e.credits.toString()}
            hint={e.quotaLimit != null ? format(D.quotaUsed, { used: e.quotaUsed, limit: e.quotaLimit }) + (e.credits > 0n ? ` · ${D.credits} ${e.credits}` : "") : D.credits}
          />
        ))}
      </StatGrid>

      <Section title={D.usage}>
        {events.length === 0 ? (
          <Empty>{D.noUsage}</Empty>
        ) : (
          <Table head={[D.date, D.product, D.status, D.units, D.latency]}>
            {events.map((e) => (
              <tr key={e.id}>
                <td className="tabular-nums text-muted-foreground">{dateTimeFmt(e.createdAt, locale)}</td>
                <td>{e.product.name}{e.isPlayground && <span className="ml-1 text-xs text-muted-foreground">(démo)</span>}</td>
                <td>
                  <Badge variant={e.status === "OK" ? "success" : e.status === "ERROR" ? "danger" : "warning"}>{e.status}</Badge>
                  {e.errorCode && <span className="ml-2 font-mono text-xs text-muted-foreground">{e.errorCode}</span>}
                </td>
                <td className="tabular-nums">{e.units}</td>
                <td className="tabular-nums text-muted-foreground">{e.latencyMs} ms</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </div>
  );
}
