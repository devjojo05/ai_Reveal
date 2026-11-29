import { db } from "@/server/db";
import { requireUser } from "@/server/auth/current";
import { getDictionary } from "@/i18n/server";
import { SubNav } from "@/components/ui/sub-nav";
import { Container } from "@/components/ui/kit";

export const metadata = { title: "Creator Studio", robots: { index: false } };

export default async function StudioLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser("/studio");
  const [{ t }, creator] = await Promise.all([getDictionary(), db.creatorProfile.findUnique({ where: { userId: user.id }, select: { id: true } })]);
  const N = t.studio.nav;
  return (
    <Container size="xl">
      {creator && (
        <SubNav
          items={[
            { href: "/studio", label: N.overview, exact: true },
            { href: "/studio/products", label: N.products },
            { href: "/studio/connectors", label: N.connectors },
            { href: "/studio/store", label: N.store },
            { href: "/studio/discounts", label: N.discounts },
            { href: "/studio/customers", label: N.customers },
            { href: "/studio/payouts", label: N.payouts },
          ]}
        />
      )}
      {children}
    </Container>
  );
}
