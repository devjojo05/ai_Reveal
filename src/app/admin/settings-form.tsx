"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useI18n } from "@/i18n/client";
import { format, intlLocale } from "@/i18n";
import { api, errorMessage } from "@/lib/api-client";
import { computeSplit, formatAmount } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Alert, Field, Input } from "@/components/ui/primitives";

interface Settings {
  "commission.standard_bps": number;
  "signup.enabled": boolean;
}

export function SettingsForm({ initial, canWrite }: { initial: Settings; canWrite: boolean }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [percent, setPercent] = useState(String(initial["commission.standard_bps"] / 100));
  const [signupEnabled, setSignupEnabled] = useState(initial["signup.enabled"]);
  const [status, setStatus] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  // Saisie en % avec au plus 2 décimales → points de base entiers (0 à 5000).
  const bps = /^\d{1,2}([.,]\d{1,2})?$/.test(percent.trim()) ? Math.round(Number(percent.replace(",", ".")) * 100) : NaN;
  const bpsValid = Number.isInteger(bps) && bps >= 0 && bps <= 5000;
  // Exemple sur une vente de 100 USDC (6 décimales : 100 000 000 unités mineures).
  const example = bpsValid ? computeSplit({ gross: 100_000_000n, commissionBps: bps }) : null;
  const L = intlLocale(locale);

  const save = (key: keyof Settings, value: number | boolean) =>
    start(async () => {
      const r = await api(`/api/v1/admin/settings`, { method: "PATCH", body: { key, value } });
      setStatus(r.ok ? { tone: "success", text: t.admin.saved } : { tone: "danger", text: errorMessage(t, r.error.code) });
      if (r.ok) router.refresh();
    });

  return (
    <div className="flex flex-col gap-6">
      {status && <Alert tone={status.tone}>{status.text}</Alert>}

      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (bpsValid) save("commission.standard_bps", bps);
        }}
      >
        <Field label={`${t.admin.commission} (%)`} htmlFor="commission" hint={t.admin.commissionHelp} error={bpsValid ? undefined : t.errors.generic}>
          <div className="flex max-w-xs gap-2">
            <Input
              id="commission"
              inputMode="decimal"
              value={percent}
              onChange={(e) => setPercent(e.target.value)}
              disabled={!canWrite}
              aria-invalid={!bpsValid}
            />
            {canWrite && (
              <Button type="submit" disabled={pending || !bpsValid || bps === initial["commission.standard_bps"]}>
                {pending ? t.common.saving : t.common.save}
              </Button>
            )}
          </div>
        </Field>
        {example && (
          <p className="text-xs text-muted-foreground">
            {format(t.admin.commissionExample, {
              amount: formatAmount(example.gross, "USDC", L),
              commission: formatAmount(example.platformCommission, "USDC", L),
              net: formatAmount(example.creatorNet, "USDC", L),
            })}
          </p>
        )}
      </form>

      <label className="flex items-center gap-3 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-[var(--primary)]"
          checked={signupEnabled}
          disabled={!canWrite || pending}
          onChange={(e) => {
            setSignupEnabled(e.target.checked);
            save("signup.enabled", e.target.checked);
          }}
        />
        {t.admin.signupEnabled}
      </label>
    </div>
  );
}
