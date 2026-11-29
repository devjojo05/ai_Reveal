import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { WalletLogin } from "@/components/auth/forms";
import { SolanaProvider } from "@/components/solana/wallet-provider";
import { getCurrentUser } from "@/server/auth/current";
import { solanaConfig } from "@/server/payments/solana";
import { getDictionary } from "@/i18n/server";
import { safeNext } from "@/lib/safe-next";

export const metadata = { title: "Connexion" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; reauth?: string; switch?: string }> }) {
  const { next, reauth, switch: switching } = await searchParams;
  if (reauth !== "1" && switching !== "1" && (await getCurrentUser())) redirect(safeNext(next));
  const { t } = await getDictionary();
  const cfg = solanaConfig();
  return (
    <AuthShell title={reauth === "1" ? t.auth2.reauthTitle : t.wallet.title} subtitle={reauth === "1" ? t.auth2.reauthSubtitle : t.wallet.subtitle}>
      <SolanaProvider cluster={cfg.cluster} rpcUrl={cfg.rpcUrl}>
        <WalletLogin next={next} switching={switching === "1"} />
      </SolanaProvider>
    </AuthShell>
  );
}
