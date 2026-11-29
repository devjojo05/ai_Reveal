"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { useI18n } from "@/i18n/client";
import { api, errorMessage, fieldErrors, type ApiErrorBody } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/primitives";

/**
 * Formulaire générique relié à l'API REST. Les champs sont des <input>
 * classiques ; leur attribut `data-type` indique la conversion :
 *   number | int | boolean | list (une valeur par ligne) | csv | nullable
 * Après succès : rafraîchit la page (ou redirige), et affiche `successText`.
 */
export function ApiForm({
  endpoint,
  method = "POST",
  children,
  submitLabel,
  successText,
  redirectTo,
  redirectWithId,
  extra,
  className,
  resetOnSuccess,
  onSuccessShow,
}: {
  endpoint: string;
  method?: "POST" | "PATCH" | "PUT" | "DELETE";
  children: ReactNode;
  submitLabel: string;
  successText?: string;
  redirectTo?: string;
  /** Redirige vers `${redirectWithId}${data.id}` après création. */
  redirectWithId?: string;
  extra?: Record<string, unknown>;
  className?: string;
  resetOnSuccess?: boolean;
  /** Clé de la réponse à afficher une seule fois (ex. une clé API générée). */
  onSuccessShow?: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<ApiErrorBody | null>(null);
  const [done, setDone] = useState(false);
  const [revealed, setRevealed] = useState<string | null>(null);
  const fields = fieldErrors(t, error ?? undefined);

  return (
    <form
      className={className ?? "flex flex-col gap-4"}
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const body: Record<string, unknown> = { ...extra };
        for (const el of Array.from(form.elements) as (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[]) {
          if (!el.name || el.disabled) continue;
          const type = el.dataset.type;
          const raw = el instanceof HTMLInputElement && el.type === "checkbox" ? el.checked : el.value;
          let v: unknown = raw;
          if (el instanceof HTMLInputElement && el.type === "checkbox") v = el.checked;
          else if (type === "number") v = raw === "" ? null : Number(raw);
          else if (type === "int") v = raw === "" ? null : Number.parseInt(String(raw), 10);
          else if (type === "list") v = String(raw).split("\n").map((x) => x.trim()).filter(Boolean);
          else if (type === "csv") v = String(raw).split(",").map((x) => x.trim()).filter(Boolean);
          else if (type === "nullable") v = raw === "" ? null : raw;
          else if (type === "omit-empty" && raw === "") continue;
          if (el instanceof HTMLInputElement && el.type === "checkbox" && el.dataset.group) {
            const list = (body[el.dataset.group] as string[] | undefined) ?? [];
            if (el.checked) list.push(el.value);
            body[el.dataset.group] = list;
            continue;
          }
          // Noms pointés (« config.model ») → objet imbriqué ; une valeur vide y est omise.
          if (el.name.includes(".")) {
            if (v === null || v === "") continue;
            const [head, ...rest] = el.name.split(".");
            const obj = (body[head!] as Record<string, unknown> | undefined) ?? {};
            obj[rest.join(".")] = v;
            body[head!] = obj;
            continue;
          }
          body[el.name] = v;
        }
        start(async () => {
          setError(null);
          const r = await api<Record<string, unknown>>(endpoint, { method, body });
          if (!r.ok) return setError(r.error);
          setDone(true);
          if (onSuccessShow && typeof r.data?.[onSuccessShow] === "string") setRevealed(r.data[onSuccessShow] as string);
          if (resetOnSuccess) form.reset();
          if (redirectWithId && r.data?.id) router.push(`${redirectWithId}${r.data.id}`);
          else if (redirectTo) router.push(redirectTo);
          router.refresh();
        });
      }}
    >
      {error && (
        <Alert tone="danger">
          {errorMessage(t, error.code, error.retryAfter)}
          {error.code === "reauth_required" && <ReauthLink />}
          {Object.keys(fields).length > 0 && (
            <ul className="mt-1 list-inside list-disc text-xs">
              {Object.entries(fields).map(([k, v]) => (
                <li key={k}>
                  <span className="font-mono">{k}</span> : {v}
                </li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      {done && successText && !error && <Alert tone="success">{successText}</Alert>}
      {revealed && <SecretReveal value={revealed} />}
      {children}
      <div>
        <Button type="submit" disabled={pending}>{pending ? t.common.saving : submitLabel}</Button>
      </div>
    </form>
  );
}

export function SecretReveal({ value }: { value: string }) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-[color-mix(in_oklab,var(--warning)_40%,var(--border))] bg-muted p-3">
      <code className="flex-1 break-all font-mono text-xs">{value}</code>
      <CopyButton value={value} />
    </div>
  );
}

/** Bouton d'action unique (ex. « Approuver », « Révoquer ») avec confirmation facultative. */
export function ActionButton({
  endpoint,
  method = "POST",
  body,
  label,
  confirmText,
  variant = "outline",
  size = "sm",
  redirectTo,
  prompt,
}: {
  endpoint: string;
  method?: "POST" | "PATCH" | "PUT" | "DELETE";
  body?: Record<string, unknown>;
  label: string;
  confirmText?: string;
  variant?: "default" | "outline" | "ghost" | "danger" | "secondary";
  size?: "sm" | "md";
  redirectTo?: string;
  /** Demande une saisie (motif, référence…) envoyée sous cette clé. */
  prompt?: { key: string; label: string };
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<{ text: string; reauth: boolean } | null>(null);
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        type="button"
        variant={variant}
        size={size}
        disabled={pending}
        onClick={() => {
          if (confirmText && !window.confirm(confirmText)) return;
          let payload = body ?? {};
          if (prompt) {
            const v = window.prompt(prompt.label);
            if (!v) return;
            payload = { ...payload, [prompt.key]: v };
          }
          start(async () => {
            const r = await api(endpoint, { method, body: payload });
            if (!r.ok) return setError({ text: errorMessage(t, r.error.code, r.error.retryAfter), reauth: r.error.code === "reauth_required" });
            setError(null);
            if (redirectTo) router.push(redirectTo);
            router.refresh();
          });
        }}
      >
        {pending ? "…" : label}
      </Button>
      {error && (
        <span className="text-xs text-danger">
          {error.text}
          {error.reauth && <ReauthLink />}
        </span>
      )}
    </span>
  );
}

/** Action sensible : reconnexion par signature du wallet, puis retour sur la page en cours. */
export function ReauthLink() {
  const { t } = useI18n();
  const here = typeof window === "undefined" ? "/" : `${window.location.pathname}${window.location.search}`;
  return (
    <a href={`/login?reauth=1&next=${encodeURIComponent(here)}`} className="ml-1 font-medium underline underline-offset-2">
      {t.auth2.reauthLink}
    </a>
  );
}

export function CopyButton({ value }: { value: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check /> : <Copy />}
      {copied ? t.dash.copied : t.dash.copy}
    </Button>
  );
}
