"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useI18n } from "@/i18n/client";
import { api, errorMessage } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Alert, Field, Input } from "@/components/ui/primitives";

export interface ReviewSettings {
  "review.auto": boolean;
  "review.max_load_gb": number;
  "review.ai_policy": "off" | "auto" | "required";
  "review.ai_model": string;
}

/** Réglages de la vérification automatique (super administrateurs ; chaque changement est audité). */
export function ReviewSettingsForm({ initial, canWrite, models, aiConfigured }: { initial: ReviewSettings; canWrite: boolean; models: readonly string[]; aiConfigured: boolean }) {
  const { t } = useI18n();
  const R = t.adminx.pkg.settings;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [maxLoad, setMaxLoad] = useState(String(initial["review.max_load_gb"]));
  const [status, setStatus] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const save = (key: keyof ReviewSettings, value: unknown) =>
    start(async () => {
      const r = await api(`/api/v1/admin/settings`, { method: "PATCH", body: { key, value } });
      setStatus(r.ok ? { tone: "success", text: t.admin.saved } : { tone: "danger", text: errorMessage(t, r.error.code) });
      if (r.ok) router.refresh();
    });

  const maxValid = /^\d{1,3}$/.test(maxLoad) && Number(maxLoad) >= 1 && Number(maxLoad) <= 512;

  return (
    <div className="flex flex-col gap-4 text-sm">
      {status && <Alert tone={status.tone}>{status.text}</Alert>}
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 size-4 accent-foreground" checked={initial["review.auto"]} disabled={!canWrite || pending} onChange={(e) => save("review.auto", e.target.checked)} />
        <span>
          <span className="font-medium">{R.auto}</span>
          <span className="block text-xs text-muted-foreground">{R.autoHelp}</span>
        </span>
      </label>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (maxValid) save("review.max_load_gb", Number(maxLoad));
        }}
      >
        <Field label={R.maxLoad} htmlFor="max-load" hint={R.maxLoadHelp}>
          <Input id="max-load" inputMode="numeric" className="w-28" value={maxLoad} onChange={(e) => setMaxLoad(e.target.value)} disabled={!canWrite} aria-invalid={!maxValid} />
        </Field>
        {canWrite && (
          <Button type="submit" size="sm" disabled={pending || !maxValid || Number(maxLoad) === initial["review.max_load_gb"]}>
            {t.common.save}
          </Button>
        )}
      </form>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={R.aiPolicy} htmlFor="ai-policy" hint={aiConfigured ? R.aiConfigured : R.aiNotConfigured}>
          <select id="ai-policy" className="h-9 border bg-background px-2" value={initial["review.ai_policy"]} disabled={!canWrite || pending} onChange={(e) => save("review.ai_policy", e.target.value)}>
            <option value="off">{R.aiOff}</option>
            <option value="auto">{R.aiAuto}</option>
            <option value="required">{R.aiRequired}</option>
          </select>
        </Field>
        <Field label={R.aiModel} htmlFor="ai-model">
          <select id="ai-model" className="h-9 border bg-background px-2" value={initial["review.ai_model"]} disabled={!canWrite || pending} onChange={(e) => save("review.ai_model", e.target.value)}>
            {models.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </Field>
      </div>
    </div>
  );
}
