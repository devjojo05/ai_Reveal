import { requireUser } from "@/server/auth/current";
import { db } from "@/server/db";
import { solanaConfig } from "@/server/payments/solana";
import { getDictionary } from "@/i18n/server";
import { format } from "@/i18n";
import { dateFmt } from "@/lib/format";
import { SolanaProvider } from "@/components/solana/wallet-provider";
import { WalletPanel } from "@/components/solana/wallet-panel";
import { ActionButton } from "@/components/forms/api-form";
import { Alert } from "@/components/ui/primitives";
import { Empty, Section, Table } from "@/components/ui/kit";

export const metadata = { title: "Wallet" };

export default async function WalletPage() {
  const user = await requireUser("/dashboard/wallet");
  const [{ t, locale }, wallets, payments] = await Promise.all([
    getDictionary(),
    db.walletLink.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" } }),
    db.order.findMany({ where: { buyerId: user.id, provider: "SOLANA", status: "PAID" }, orderBy: { paidAt: "desc" }, take: 50, include: { product: { select: { name: true } } } }),
  ]);
  const cfg = solanaConfig();
  const D = t.dash;
  return (
    <div>
      <p className="max-w-2xl text-sm text-muted-foreground">{D.walletIntro}</p>
      <Alert tone="warning" className="mt-4">{D.seedWarning}</Alert>
      <Section title={t.dash.nav.wallet} description={format(t.checkout.cluster, { cluster: cfg.cluster })}>
        <SolanaProvider cluster={cfg.cluster} rpcUrl={cfg.rpcUrl}>
          <WalletPanel usdcMint={cfg.usdcMint} linked={wallets.map((w) => w.address)} />
        </SolanaProvider>
      </Section>
      <Section title={D.linkedWallets}>
        {wallets.length === 0 ? (
          <Empty>{D.noLinkedWallets}</Empty>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {wallets.map((w) => (
              <li key={w.id} className="flex items-center justify-between gap-3 py-2">
                <span className="break-all font-mono text-xs">{w.address}</span>
                <ActionButton endpoint={`/api/v1/me/wallets/${w.id}`} method="DELETE" label={D.remove} variant="ghost" />
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Transactions">
        {payments.length === 0 ? (
          <Empty>{D.noOrders}</Empty>
        ) : (
          <Table head={[D.date, D.product, "Signature"]}>
            {payments.map((p) => (
              <tr key={p.id}>
                <td className="text-muted-foreground">{dateFmt(p.paidAt!, locale, "short")}</td>
                <td>{p.product.name}</td>
                <td>
                  <a className="font-mono text-xs text-primary hover:underline" target="_blank" rel="noopener noreferrer" href={`https://explorer.solana.com/tx/${p.providerRef}${cfg.cluster === "mainnet-beta" ? "" : `?cluster=${cfg.cluster}`}`}>
                    {p.providerRef?.slice(0, 16)}…
                  </a>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </div>
  );
}
