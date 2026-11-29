import { db } from "@/server/db";
import { getDictionary } from "@/i18n/server";
import { dateTimeFmt } from "@/lib/format";
import { Input } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Empty, Section, Table } from "@/components/ui/kit";

export default async function AdminAudit({ searchParams }: { searchParams: Promise<{ action?: string }> }) {
  const [{ t, locale }, { action }] = await Promise.all([getDictionary(), searchParams]);
  const logs = await db.auditLog.findMany({
    where: action ? { action: { startsWith: action } } : {},
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { actor: { select: { email: true } } },
  });
  const A = t.admin;
  return (
    <Section title={A.audit}>
      <form className="mb-4 flex gap-2" method="get">
        <Input name="action" defaultValue={action} placeholder="billing. · admin. · auth.login" className="max-w-xs" aria-label={A.action} />
        <Button type="submit" variant="outline">{t.market.apply}</Button>
      </form>
      {logs.length === 0 ? (
        <Empty>{A.auditEmpty}</Empty>
      ) : (
        <Table head={[A.date, A.action, A.actor, A.target]} minWidth={760}>
          {logs.map((l) => (
            <tr key={l.id}>
              <td className="tabular-nums text-muted-foreground">{dateTimeFmt(l.createdAt, locale)}</td>
              <td className="font-mono text-xs">{l.action}</td>
              <td>{l.actor?.email ?? "—"}</td>
              <td className="font-mono text-xs text-muted-foreground">{l.targetType ? `${l.targetType}:${l.targetId}` : "—"}</td>
            </tr>
          ))}
        </Table>
      )}
    </Section>
  );
}
