"use client";

import { useState } from "react";
import { useI18n } from "@/i18n/client";
import { SolanaPay, type ExpectedPaymentView } from "@/components/solana/solana-pay";
import { Alert } from "@/components/ui/primitives";

/** Paiement depuis le lien de l'app de bureau : confirmation par le jeton du lien, puis retour à l'app. */
export function PayClient(props: { orderId: string; token: string; payment: ExpectedPaymentView; amountLabel: string; shares: { creator: string; platform: string } }) {
  const { t } = useI18n();
  const [paid, setPaid] = useState(false);
  if (paid) return <Alert tone="success">{t.pay.paidBackToApp}</Alert>;
  return (
    <SolanaPay
      orderId={props.orderId}
      payment={props.payment}
      amountLabel={props.amountLabel}
      shares={props.shares}
      confirmUrl={`/api/v1/pay/${props.orderId}/confirm?t=${encodeURIComponent(props.token)}`}
      onPaid={() => setPaid(true)}
    />
  );
}
