import { AuthShell } from "@/components/auth/auth-shell";
import { VerifyEmail } from "@/components/auth/forms";
import { Alert } from "@/components/ui/primitives";
import { getDictionary } from "@/i18n/server";

export const metadata = { title: "Vérification", referrer: "no-referrer" };

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const [{ token }, { t }] = await Promise.all([searchParams, getDictionary()]);
  return (
    <AuthShell title={t.auth.verifyTitle}>
      {token ? <VerifyEmail token={token} /> : <Alert tone="danger">{t.errors.token_invalid}</Alert>}
    </AuthShell>
  );
}
