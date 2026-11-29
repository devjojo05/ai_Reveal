"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletButton } from "@/components/solana/wallet-button";
import { useI18n } from "@/i18n/client";
import { format } from "@/i18n";
import { api, errorMessage } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/primitives";
import { explorerTx } from "./wallet-provider";

import { buildPaymentTransaction, type ExpectedPaymentView } from "@/lib/solana-tx";

export type { ExpectedPaymentView };

export function SolanaPay({ orderId, payment, amountLabel, shares, confirmUrl, onPaid }: {
  orderId: string;
  payment: ExpectedPaymentView;
  amountLabel: string;
  shares: { creator: string; platform: string };
  /** Adresse de confirmation (par défaut : session de l'acheteur). La page de paiement de l'app de bureau passe un lien signé. */
  confirmUrl?: string;
  onPaid?: () => void;
}) {
  const { t } = useI18n();
  const C = t.checkout;
  const router = useRouter();
  const { connection } = useConnection();
  const { publicKey, sendTransaction, wallets } = useWallet();
  const [state, setState] = useState<"idle" | "sending" | "confirming" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const polling = useRef(false);

  // Après l'envoi, on interroge le serveur jusqu'à la finalisation on-chain.
  useEffect(() => {
    if (state !== "confirming" || !signature || polling.current) return;
    polling.current = true;
    let stop = false;
    const tick = async () => {
      while (!stop) {
        const r = await api<{ status: string; reason?: string }>(confirmUrl ?? `/api/v1/orders/${orderId}/solana/confirm`, { body: { signature } });
        if (r.ok && r.data.status === "paid") return onPaid ? onPaid() : router.refresh();
        if (r.ok && r.data.status === "invalid") {
          setState("error");
          setError(r.data.reason ?? "invalid");
          return;
        }
        await new Promise((res) => setTimeout(res, 4000));
      }
    };
    void tick();
    return () => {
      stop = true;
      polling.current = false;
    };
  }, [state, signature, orderId, router, confirmUrl, onPaid]);

  const pay = async () => {
    if (!publicKey) return;
    setError(null);
    setState("sending");
    try {
      const tx = buildPaymentTransaction(publicKey, payment);
      const sig = await sendTransaction(tx, connection);
      setSignature(sig);
      setState("confirming");
    } catch (e) {
      setState("error");
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[1fr_auto] gap-y-1.5 text-sm">
        <dt className="text-muted-foreground">{C.toCreator}</dt>
        <dd className="text-right tabular-nums">{shares.creator}</dd>
        <dt className="text-muted-foreground">{C.toPlatform}</dt>
        <dd className="text-right tabular-nums">{shares.platform}</dd>
      </dl>
      <p className="text-xs text-muted-foreground">{C.networkFees} {format(C.cluster, { cluster: payment.cluster })}</p>
      {wallets.length === 0 && <Alert tone="warning">{C.noWallet}</Alert>}
      <div className="flex flex-wrap items-center gap-3">
        <WalletButton />
        {publicKey && state !== "confirming" && (
          <Button onClick={pay} disabled={state === "sending"}>{state === "sending" ? C.sending : format(C.pay, { amount: amountLabel })}</Button>
        )}
      </div>
      {state === "confirming" && <Alert tone="info">{C.confirming}</Alert>}
      {signature && (
        <a className="text-xs text-primary underline-offset-4 hover:underline" href={explorerTx(signature, payment.cluster)} target="_blank" rel="noopener noreferrer">
          {C.explorer} ↗
        </a>
      )}
      {error && <Alert tone="danger">{errorMessage(t, error)}{error && !(error in t.apiErrors) ? ` (${error})` : ""}</Alert>}
    </div>
  );
}
