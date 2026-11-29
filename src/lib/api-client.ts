import type { Dictionary } from "@/i18n/fr";
import { format } from "@/i18n";

export interface ApiErrorBody {
  code: string;
  details?: Record<string, string>;
  retryAfter?: number;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; error: ApiErrorBody };

/** Appel JSON vers l'API interne (même origine ; le cookie de session part automatiquement). */
export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: init.body === undefined ? undefined : { "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: "same-origin",
    });
    const json = (await res.json().catch(() => null)) as { data?: T; error?: ApiErrorBody } | null;
    if (res.ok) return { ok: true, data: json?.data as T };
    return { ok: false, status: res.status, error: json?.error ?? { code: "generic" } };
  } catch {
    return { ok: false, status: 0, error: { code: "network" } };
  }
}

/** Traduit un code d'erreur (ou de validation) en message lisible. */
export function errorMessage(t: Dictionary, code: string | undefined, retryAfter?: number): string {
  const messages = { ...(t.apiErrors as Record<string, string>), ...(t.errors as Record<string, string>) };
  const msg = (code && messages[code]) || t.errors.generic;
  return format(msg, { minutes: Math.max(1, Math.ceil((retryAfter ?? 60) / 60)) });
}

/** Erreurs de validation champ par champ, traduites. */
export function fieldErrors(t: Dictionary, error: ApiErrorBody | undefined): Record<string, string> {
  if (!error?.details) return {};
  return Object.fromEntries(Object.entries(error.details).map(([k, v]) => [k, errorMessage(t, v)]));
}
