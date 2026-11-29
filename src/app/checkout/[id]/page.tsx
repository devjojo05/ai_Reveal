import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requireUser } from "@/server/auth/current";
import { solanaConfig, type ExpectedPayment } from "@/server/payments/solana";
import { getDictionary } from "@/i18n/server";
import { money } from "@/lib/format";
import { SolanaProvider } from "@/components/solana/wallet-provider";
import { SolanaPay } from "@/components/solana/solana-pay";
import { ButtonLink } from "@/components/ui/button";
import { Alert, Badge, Card, CardContent } from "@/components/ui/primitives";
import { Container } from "@/components/ui/kit";

export const metadata = { title: "Paiement", robots: { index: false } };

export default async function CheckoutPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser(`/checkout/${id}`);
  const [{ t, locale }, order] = await Promise.all([
    getDictionary(),
    db.order.findUnique({ where: { id }, include: { product: true, plan: true, invoice: true } }),
  ]);
  if (!order || order.buyerId !== user.id) notFound();
  const C = t.checkout;
  const expected = order.provider === "SOLANA" ? (order.expected as unknown as ExpectedPayment | null) : null;
  const share = (role: "creator" | "platform") => money(expected?.transfers.find((x) => x.role === role)?.amount ?? "0", order.currency, locale);

  return (
    <Container size="md">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{C.title}</h1>
        <Badge variant={order.status === "PAID" ? "success" : order.status === "PENDING" ? "warning" : "outline"}>{C.statuses[order.status]}</Badge>
      </div>

      <Card className="mt-6">
        <CardContent>
          <p className="font-medium">{order.product.name} — {order.plan.name}</p>
          <dl className="mt-4 grid grid-cols-[1fr_auto] gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">{C.subtotal}</dt>
            <dd className="text-right tabular-nums">{money(order.subtotal, order.currency, locale)}</dd>
            {order.discount > 0n && (
              <>
                <dt className="text-muted-foreground">{C.discount}</dt>
                <dd className="text-right tabular-nums">−{money(order.discount, order.currency, locale)}</dd>
              </>
            )}
            <dt className="font-medium">{C.total}</dt>
            <dd className="text-right font-semibold tabular-nums">{money(order.total, order.currency, locale)}</dd>
          </dl>
          <p className="mt-3 font-mono text-xs text-muted-foreground">{C.order} {order.id}</p>
        </CardContent>
      </Card>

      <div className="mt-6">
        {order.status === "PAID" && (
          <div className="flex flex-col gap-4">
            <Alert tone="success">{C.paid}</Alert>
            <div className="flex gap-2">
              <ButtonLink href={`/p/${order.product.slug}#try`}>{C.goToProduct}</ButtonLink>
              {order.invoice && <ButtonLink href={`/invoices/${order.invoice.id}`} variant="outline">{t.dash.invoice} {order.invoice.number}</ButtonLink>}
            </div>
          </div>
        )}

        {order.status === "PENDING" && order.provider === "SOLANA" && expected && (
          <Card>
            <CardContent>
              <h2 className="mb-4 font-medium">{C.solanaTitle}</h2>
              <SolanaProvider cluster={expected.cluster} rpcUrl={solanaConfig().rpcUrl}>
                <SolanaPay
                  orderId={order.id}
                  payment={expected}
                  amountLabel={money(order.total, order.currency, locale)}
                  shares={{ creator: share("creator"), platform: share("platform") }}
                />
              </SolanaProvider>
            </CardContent>
          </Card>
        )}

        {(order.status === "EXPIRED" || order.status === "CANCELED" || order.status === "FAILED") && <Alert tone="warning">{C.expired}</Alert>}
        {order.status === "REFUNDED" && <Alert tone="info">{C.statuses.REFUNDED}</Alert>}
      </div>
    </Container>
  );
}
