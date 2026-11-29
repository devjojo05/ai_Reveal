import { requirePermission } from "@/server/auth/current";
import { getDictionary } from "@/i18n/server";
import { SubNav } from "@/components/ui/sub-nav";
import { Container } from "@/components/ui/kit";

export const metadata = { title: "Administration", robots: { index: false } };

/** Administration : séparée du tableau de bord, invisible (404) pour les non-administrateurs. */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requirePermission("admin.access", "/admin");
  const { t } = await getDictionary();
  const N = t.adminx.nav;
  return (
    <Container size="xl">
      <SubNav
        items={[
          { href: "/admin", label: N.overview, exact: true },
          { href: "/admin/users", label: N.users },
          { href: "/admin/products", label: N.products },
          { href: "/admin/packages", label: N.packages },
          { href: "/admin/orders", label: N.orders },
          { href: "/admin/payouts", label: N.payouts },
          { href: "/admin/moderation", label: N.moderation },
          { href: "/admin/catalog", label: N.catalog },
          { href: "/admin/affiliate", label: N.affiliate },
          { href: "/admin/audit", label: N.audit },
        ]}
      />
      {children}
    </Container>
  );
}
