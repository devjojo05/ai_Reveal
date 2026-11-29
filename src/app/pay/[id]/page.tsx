import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { prepareSolanaPayment, solanaConfig, solanaConfigured } from "@/server/payments/solana";
import { verifyPayToken } from "@/server/payments/pay-link";
import { getDictionary } from "@/i18n/server";
import { money } from "@/lib/format";
import { SolanaProvider } from "@/components/solana/wallet-provider";
import { Alert, Badge, Card, CardContent } from "@/components/ui/primitives";
import { Container } from "@/components/ui/kit";
import { PayClient } from "./pay-client";

export const metadata = { title: "Paiement", robots: { index: false } };
export const dynamic = "force-dynamic";

/**
 * /pay/:commande?t=… — page de paiement ouverte par l'app de bureau. Le wallet (Phantom, Solflare…)
 * vit dans le navigateur : on signe ici, puis on revient dans l'app, qui voit le paiement confirmé.
 * Le lien signé remplace la session ; il ne permet que de payer cette commande.
 */
export default async function PayPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string }> }) {
  const [{ id }, { t: token }] = await Promise.all([params, searchParams]);
  if (!verifyPayToken(id, token)) notFound();
  const [{ t, locale }, order] = await Promise.all([getDictionary(), db.order.findUnique({ where: { id }, include: { product: true, plan: true } })]);
  if (!order || order.provider !== "SOLANA") notFound();
  const C = t.checkout;
  const expected = order.status === "PENDING" && solanaConfigured() ? await prepareSolanaPayment(order.id, order.buyerId) : null;
  const share = (role: "creator" | "platform") => money(expected?.transfers.find((x) => x.role === role)?.amount ?? "0", order.currency, locale);

  return (
    <Container size="md" className="py-12">
      <div className="mx-auto max-w-lg">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{C.title}</h1>
          <Badge variant={order.status === "PAID" ? "success" : order.status === "PENDING" ? "warning" : "outline"}>{C.statuses[order.status]}</Badge>
        </div>
        <Card className="mt-6">
          <CardContent>
            <p className="font-medium">{order.product.name} — {order.plan.name}</p>
            <dl className="mt-4 grid grid-cols-[1fr_auto] gap-y-1.5 text-sm">
              <dt className="font-medium">{C.total}</dt>
              <dd className="text-right font-semibold tabular-nums">{money(order.total, order.currency, locale)}</dd>
            </dl>
            <p className="mt-3 font-mono text-xs text-muted-foreground">{C.order} {order.id}</p>
          </CardContent>
        </Card>
        <div className="mt-6">
          {order.status === "PAID" && <Alert tone="success">{t.pay.paidBackToApp}</Alert>}
          {order.status === "PENDING" && !expected && <Alert tone="warning">{t.apiErrors.solana_not_configured}</Alert>}
          {order.status === "PENDING" && expected && (
            <Card>
              <CardContent>
                <h2 className="mb-4 font-medium">{C.solanaTitle}</h2>
                <SolanaProvider cluster={expected.cluster} rpcUrl={solanaConfig().rpcUrl}>
                  <PayClient
                    orderId={order.id}
                    token={token!}
                    payment={expected}
                    amountLabel={money(order.total, order.currency, locale)}
                    shares={{ creator: share("creator"), platform: share("platform") }}
                  />
                </SolanaProvider>
              </CardContent>
            </Card>
          )}
          {(order.status === "EXPIRED" || order.status === "CANCELED" || order.status === "FAILED") && <Alert tone="warning">{C.expired}</Alert>}
        </div>
      </div>
    </Container>
  );
}
