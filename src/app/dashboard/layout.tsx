import { requireUser } from "@/server/auth/current";
import { getDictionary } from "@/i18n/server";
import { SubNav } from "@/components/ui/sub-nav";
import { Container } from "@/components/ui/kit";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  await requireUser("/dashboard");
  const { t } = await getDictionary();
  const N = t.dash.nav;
  return (
    <Container size="lg">
      <SubNav
        items={[
          { href: "/dashboard", label: N.overview, exact: true },
          { href: "/dashboard/purchases", label: N.purchases },
          { href: "/dashboard/usage", label: N.usage },
          { href: "/dashboard/wallet", label: N.wallet },
          { href: "/dashboard/library", label: N.library },
          { href: "/dashboard/security", label: N.security },
          { href: "/dashboard/affiliate", label: N.affiliate },
        ]}
      />
      {children}
    </Container>
  );
}
