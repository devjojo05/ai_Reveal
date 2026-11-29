"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useI18n } from "@/i18n/client";
import { format } from "@/i18n";
import { api, errorMessage } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Alert, Input, Label } from "@/components/ui/primitives";

export interface PlanView {
  id: string;
  kind: "SUBSCRIPTION" | "ONE_TIME" | "USAGE" | "FREE";
  currency: string;
  minQuantity: number;
  unitName: string;
  trialDays: number;
}

const CRYPTO = ["SOL", "USDC"];

/**
 * Achat d'une offre : choix du moyen de paiement (selon la devise), quantité
 * pour le paiement à l'usage, code promo. Rien n'est simulé : la commande est
 * créée côté serveur puis l'utilisateur est envoyé vers * vers la page de paiement Solana.
 */
export function PurchasePanel({
  plan,
  label,
  solanaReady,
  loggedIn,
  owned,
  trialAvailable,
  productSlug,
}: {
  plan: PlanView;
  label: string;
  solanaReady: boolean;
  loggedIn: boolean;
  owned: boolean;
  trialAvailable: boolean;
  productSlug: string;
}) {
  const { t } = useI18n();
  const P = t.product;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const crypto = CRYPTO.includes(plan.currency);
  // Paiements uniquement en crypto : SOL ou USDC sur Solana.
  const provider = plan.kind === "FREE" ? "FREE" : "SOLANA";
  const ready = provider === "FREE" || (crypto && solanaReady);

  if (!loggedIn) {
    return (
      <Button className="w-full" variant="secondary" onClick={() => router.push(`/login?next=/p/${productSlug}`)}>
        {P.loginToBuy}
      </Button>
    );
  }
  if (owned && plan.kind !== "USAGE" && plan.kind !== "SUBSCRIPTION") {
    return <p className="text-center text-xs font-medium">✓ {P.owned}</p>;
  }

  const order = (body: Record<string, unknown>) =>
    start(async () => {
      setError(null);
      const r = await api<{ order: { id: string; status: string } }>("/api/v1/orders", { body });
      if (!r.ok) return setError(errorMessage(t, r.error.code, r.error.retryAfter));
      router.push(`/checkout/${r.data.order.id}`);
    });

  const trial = () =>
    start(async () => {
      const r = await api("/api/v1/trials", { body: { planId: plan.id } });
      if (!r.ok) return setError(errorMessage(t, r.error.code));
      router.refresh();
    });

  if (plan.kind === "FREE") {
    return (
      <div className="flex flex-col gap-2">
        <Button className="w-full" disabled={pending || owned} onClick={() => order({ planId: plan.id, provider: "FREE" })}>
          {owned ? P.owned : label}
        </Button>
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {trialAvailable && plan.trialDays > 0 && (
        <Button className="w-full" variant="secondary" disabled={pending} onClick={trial}>
          {format(P.startTrial, { days: plan.trialDays })}
        </Button>
      )}
      {!open ? (
        <Button className="w-full" onClick={() => setOpen(true)} disabled={!ready}>{label}</Button>
      ) : (
        <form
          className="flex flex-col gap-3 rounded-md border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            order({
              planId: plan.id,
              provider,
              quantity: plan.kind === "USAGE" ? Number(f.get("quantity")) : undefined,
              discountCode: (f.get("discountCode") as string) || null,
            });
          }}
        >
          {plan.kind === "USAGE" && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`q-${plan.id}`}>{format(P.quantity, { unit: plan.unitName })}</Label>
              <Input id={`q-${plan.id}`} name="quantity" type="number" min={plan.minQuantity} step={1} defaultValue={plan.minQuantity} required />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`d-${plan.id}`}>{P.discountCode}</Label>
            <Input id={`d-${plan.id}`} name="discountCode" maxLength={30} autoComplete="off" />
          </div>
          <p className="text-xs text-muted-foreground">
            {P.payWith} : <strong className="text-foreground">{P.paySolana} ({plan.currency})</strong>
          </p>
          <Button type="submit" disabled={pending}>{pending ? t.common.loading : P.continue}</Button>
        </form>
      )}
      {!ready && <p className="text-xs text-warning">{P.solanaUnavailable}</p>}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}

export function ReviewForm({ slug }: { slug: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [rating, setRating] = useState(5);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        start(async () => {
          const r = await api(`/api/v1/products/${slug}/reviews`, { body: { rating, title: (f.get("title") as string) || undefined, body: f.get("body") } });
          setMsg(r.ok ? { ok: true, text: t.product.reviewSaved } : { ok: false, text: errorMessage(t, r.error.code) });
          if (r.ok) router.refresh();
        });
      }}
    >
      {msg && <Alert tone={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
      <div className="flex items-center gap-1" role="radiogroup" aria-label={t.product.rating}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n}/5`} onClick={() => setRating(n)} className={n <= rating ? "text-foreground" : "text-muted-foreground/40"}>
            ★
          </button>
        ))}
      </div>
      <Input name="title" placeholder={t.product.reviewTitle} maxLength={120} />
      <textarea name="body" required minLength={10} maxLength={4000} placeholder={t.product.reviewBody} className="min-h-24 rounded-md border border-input bg-transparent px-3 py-2 text-sm" />
      <div>
        <Button type="submit" size="sm" disabled={pending}>{t.product.submitReview}</Button>
      </div>
    </form>
  );
}

export function ReportForm({ productId }: { productId: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (sent) return <p className="text-xs text-muted-foreground">{sent}</p>;
  if (!open) return <button type="button" className="text-xs text-muted-foreground underline-offset-4 hover:underline" onClick={() => setOpen(true)}>{t.product.report}</button>;
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        start(async () => {
          const r = await api("/api/v1/reports", { body: { targetType: "PRODUCT", targetId: productId, reason: f.get("reason"), details: (f.get("details") as string) || undefined } });
          setSent(r.ok ? t.product.reportSent : errorMessage(t, r.error.code));
        });
      }}
    >
      <p className="text-xs font-medium">{t.product.reportTitle}</p>
      <select name="reason" className="h-9 rounded-md border border-input bg-card px-2 text-sm">
        {Object.entries(t.product.reportReasons).map(([k, v]) => (
          <option key={k} value={k}>{v}</option>
        ))}
      </select>
      <textarea name="details" maxLength={2000} placeholder={t.product.reportDetails} className="min-h-16 rounded-md border border-input bg-transparent px-3 py-2 text-sm" />
      <div>
        <Button type="submit" size="sm" variant="outline" disabled={pending}>{t.product.report}</Button>
      </div>
    </form>
  );
}
