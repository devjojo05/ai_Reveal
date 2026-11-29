"use client";

import { useState, useTransition } from "react";
import { Check, X } from "lucide-react";
import { useI18n } from "@/i18n/client";
import { api, errorMessage, type ApiErrorBody } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/primitives";

/** Boutons Autoriser / Refuser d'une demande de connexion de la CLI. */
export function CliDecision({ userCode }: { userCode: string }) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<"approved" | "denied" | null>(null);
  const [error, setError] = useState<ApiErrorBody | null>(null);

  if (result === "approved") return <Alert tone="success">{t.cli.approved}</Alert>;
  if (result === "denied") return <Alert tone="info">{t.cli.denied}</Alert>;

  const decide = (approve: boolean) =>
    start(async () => {
      setError(null);
      const r = await api<{ approved: boolean }>("/api/v1/cli/device/approve", { method: "POST", body: { userCode, approve } });
      if (!r.ok) return setError(r.error);
      setResult(r.data.approved ? "approved" : "denied");
    });

  return (
    <div className="flex flex-col gap-3">
      {error && <Alert tone="danger">{errorMessage(t, error.code, error.retryAfter)}</Alert>}
      <div className="flex flex-wrap gap-3">
        <Button onClick={() => decide(true)} disabled={pending} data-testid="cli-approve">
          <Check className="size-4" aria-hidden /> {t.cli.approve}
        </Button>
        <Button variant="outline" onClick={() => decide(false)} disabled={pending}>
          <X className="size-4" aria-hidden /> {t.cli.deny}
        </Button>
      </div>
    </div>
  );
}
