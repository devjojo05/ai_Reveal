import { requirePermission } from "@/server/auth/current";
import { getDictionary } from "@/i18n/server";
import { SubNav } from "@/components/ui/sub-nav";
import { Container } from "@/components/ui/kit";

export const metadata = { title: "Administration", robots: { index: false } };

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requirePermission("admin.access", "/admin");
  const { t, locale } = await getDictionary();
  const N = t.adminx.nav;
  return (
    <Container size="xl">
      <form action="/admin/search" method="get" className="mb-4 flex gap-2 pt-6">
        <input name="q" placeholder={locale === "en" ? "Search an account, wallet, product or order…" : "Chercher un compte, un wallet, un produit, une commande…"} className="h-10 w-full max-w-xl rounded-md border border-foreground bg-background px-3 text-sm" />
      </form>
      <SubNav
        items={[
          { href: "/admin", label: N.overview, exact: true },
          { href: "/admin/users", label: N.users },
          { href: "/admin/products", label: N.products },
          { href: "/admin/packages", label: N.packages },
          { href: "/admin/verify", label: N.verify },
          { href: "/admin/orders", label: N.orders },
          { href: "/admin/payouts", label: N.payouts },
          { href: "/admin/moderation", label: N.moderation },
          { href: "/admin/catalog", label: N.catalog },
          { href: "/admin/affiliate", label: N.affiliate },
          { href: "/admin/program", label: N.program },
          { href: "/admin/audit", label: N.audit },
        ]}
      />
      {children}
    </Container>
  );
}
