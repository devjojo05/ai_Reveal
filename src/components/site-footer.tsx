import Link from "next/link";
import { brand } from "@/config/brand";
import { getDictionary } from "@/i18n/server";
import { solanaConfig } from "@/server/payments/solana";

export async function SiteFooter() {
  const { t } = await getDictionary();
  const cluster = solanaConfig().cluster;
  return (
    <footer className="border-t">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-8 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>© {new Date().getFullYear()} {brand.name}. {t.footer.rights}</p>
        <nav className="flex flex-wrap gap-4">
          <Link href="/download" className="hover:text-foreground">{t.site.download}</Link>
          <Link href="/download#developpeurs" className="hover:text-foreground">{t.nav2.developers}</Link>
          <Link href="/legal/terms" className="hover:text-foreground">{t.legal.terms}</Link>
          <Link href="/legal/privacy" className="hover:text-foreground">{t.legal.privacy}</Link>
        </nav>
        {cluster !== "mainnet-beta" && <p>{t.footer.devnet}</p>}
      </div>
    </footer>
  );
}
