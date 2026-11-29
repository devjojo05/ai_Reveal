import Link from "next/link";
import { Shield } from "lucide-react";
import { getCurrentUser } from "@/server/auth/current";
import { getDictionary } from "@/i18n/server";
import { hasPermission } from "@/lib/rbac";
import { Logo } from "./logo";
import { ButtonLink } from "./ui/button";
import { LogoutButton, PreferencesControls } from "./header-client";

export async function SiteHeader() {
  const [user, { t }] = await Promise.all([getCurrentUser(), getDictionary()]);
  return (
    <header className="sticky top-0 z-40 border-b bg-[color-mix(in_oklab,var(--background)_92%,transparent)] backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 sm:gap-6 sm:px-6">
        <Logo />
        <nav className="hidden items-center gap-5 text-sm text-muted-foreground md:flex">
          <Link href="/download#developpeurs" className="transition-colors hover:text-foreground">{t.nav2.developers}</Link>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <PreferencesControls />
          {user ? (
            <>
              {hasPermission(user.roles, "admin.access") && (
                <ButtonLink href="/admin" variant="ghost" size="sm" aria-label={t.common.admin}>
                  <Shield />
                  <span className="hidden sm:inline">{t.common.admin}</span>
                </ButtonLink>
              )}
              <ButtonLink href="/dashboard" variant="secondary" size="sm">
                {t.common.dashboard}
              </ButtonLink>
              <LogoutButton />
            </>
          ) : (
            <ButtonLink href="/download" size="sm">{t.site.download}</ButtonLink>
          )}
        </div>
      </div>
    </header>
  );
}
