"use client";

import { useState } from "react";
import { useI18n } from "@/i18n/client";
import { format } from "@/i18n";
import { api } from "@/lib/api-client";

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export function SwitchAccount({ next, wallet, name }: { next: string; wallet: string | null; name: string }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border border-line-soft px-4 py-3 text-sm">
      <span>{format(t.wallet.connectedAs, { account: wallet ? `${name} · ${short(wallet)}` : name })}</span>
      <button
        type="button"
        disabled={busy}
        className="font-medium underline underline-offset-4 disabled:opacity-50"
        onClick={async () => {
          setBusy(true);
          await api("/api/v1/auth/logout", { body: {} }).catch(() => null);
          window.location.href = `/login?switch=1&next=${encodeURIComponent(next)}`;
        }}
      >
        {t.wallet.useAnother}
      </button>
    </div>
  );
}
