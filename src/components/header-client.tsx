"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { LogOut, Moon, Sun } from "lucide-react";
import { useI18n } from "@/i18n/client";
import { api } from "@/lib/api-client";
import { Button } from "./ui/button";

export function PreferencesControls() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();

  const toggleTheme = () => {
    const html = document.documentElement;
    const next = html.classList.contains("dark") ? "light" : "dark";
    html.classList.toggle("dark", next === "dark");
    void api("/api/v1/preferences", { body: { theme: next } });
  };

  const switchLocale = () =>
    start(async () => {
      await api("/api/v1/preferences", { body: { locale: locale === "fr" ? "en" : "fr" } });
      router.refresh();
    });

  return (
    <div className="flex items-center">
      <Button variant="ghost" size="sm" onClick={switchLocale} disabled={pending} aria-label={t.common.language} className="font-mono uppercase">
        {locale === "fr" ? "EN" : "FR"}
      </Button>
      <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label={t.common.theme}>
        <Sun className="hidden dark:block" />
        <Moon className="dark:hidden" />
      </Button>
    </div>
  );
}

export function LogoutButton() {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      variant="ghost"
      size="icon"
      disabled={pending}
      aria-label={t.common.logout}
      title={t.common.logout}
      onClick={() =>
        start(async () => {
          await api("/api/v1/auth/logout", { body: {} });
          router.push("/");
          router.refresh();
        })
      }
    >
      <LogOut />
    </Button>
  );
}
