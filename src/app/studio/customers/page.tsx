import { requireCreatorPage } from "@/server/studio/current";
import { creatorCustomers } from "@/server/studio/analytics";
import { getDictionary } from "@/i18n/server";
import { dateFmt, money } from "@/lib/format";
import { Empty, PageHeader, Section, Table } from "@/components/ui/kit";

export default async function CustomersPage() {
  const { creator } = await requireCreatorPage("/studio/customers");
  const [{ t, locale }, customers] = await Promise.all([getDictionary(), creatorCustomers(creator.id)]);
  const S = t.studio;
  return (
    <div>
      <PageHeader title={S.nav.customers} />
      <Section title={S.nav.customers}>
        {customers.length === 0 ? (
          <Empty>{S.noCustomers}</Empty>
        ) : (
          <Table head={[t.auth.displayName, t.auth.email, S.spent, S.orders, S.lastOrder]}>
            {customers.map((c, i) => (
              <tr key={`${c.user?.id}-${c.currency}-${i}`}>
                <td>{c.user?.displayName ?? "—"}</td>
                <td className="text-muted-foreground">{c.user?.email ?? "—"}</td>
                <td className="tabular-nums">{money(c.spent, c.currency, locale)}</td>
                <td className="tabular-nums">{c.orders}</td>
                <td className="text-muted-foreground">{c.lastOrderAt ? dateFmt(c.lastOrderAt, locale, "short") : "—"}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </div>
  );
}
