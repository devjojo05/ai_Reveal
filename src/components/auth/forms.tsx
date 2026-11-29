"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import bs58 from "bs58";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { WalletButton } from "@/components/solana/wallet-button";
import { useI18n } from "@/i18n/client";
import { format } from "@/i18n";
import { api, errorMessage, type ApiErrorBody } from "@/lib/api-client";
import { Button, ButtonLink } from "@/components/ui/button";
import { Alert } from "@/components/ui/primitives";
import { safeNext } from "@/lib/safe-next";

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export function WalletLogin({ next, switching = false }: { next?: string; switching?: boolean }) {
  const { t } = useI18n();
  const W = t.wallet;
  const router = useRouter();
  const { publicKey, signMessage, connected, disconnect } = useWallet();
  const { setVisible } = useWalletModal();
  const switched = useRef(false);
  useEffect(() => {
    if (switching && connected && !switched.current) {
      switched.current = true;
      void disconnect().then(() => setVisible(true));
    }
  }, [switching, connected, disconnect, setVisible]);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const address = publicKey?.toBase58();

  const fromApp = Boolean(next?.startsWith("/cli/authorize"));
  const signIn = () =>
    start(async () => {
      if (!address) return;
      if (!signMessage) return setError(W.noSignMessage);
      setError(null);
      const challenge = await api<{ nonce: string; message: string }>("/api/v1/auth/wallet", { body: { address } }).catch(() => null);
      if (!challenge) return setError(W.networkError);
      if (!challenge.ok) return setError(errorMessage(t, challenge.error.code, challenge.error.retryAfter));
      let signature: string;
      try {
        signature = bs58.encode(await signMessage(new TextEncoder().encode(challenge.data.message)));
      } catch {
        return setError(W.rejected);
      }
      const r = await api("/api/v1/auth/wallet", { body: { address, nonce: challenge.data.nonce, signature } }).catch(() => null);
      if (!r) return setError(W.networkError);
      if (!r.ok) return setError(errorMessage(t, r.error.code, r.error.retryAfter));
      router.push(safeNext(next));
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-5">
      {fromApp && <Alert tone="info">{W.fromApp}</Alert>}
      <ol className="flex flex-col gap-3 text-sm">
        <li className="flex items-start gap-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-foreground text-xs font-semibold text-background">1</span>
          <div className="flex flex-1 flex-col gap-2">
            <span>{W.step1}</span>
            <WalletButton />
          </div>
        </li>
        <li className="flex items-start gap-3">
          <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${connected ? "bg-foreground text-background" : "border text-muted-foreground"}`}>2</span>
          <div className="flex flex-1 flex-col gap-2">
            <span className={connected ? "" : "text-muted-foreground"}>{W.step2}</span>
            {address && (
              <Button onClick={signIn} disabled={pending} size="lg">
                {pending ? W.signing : format(W.signIn, { address: short(address) })}
              </Button>
            )}
            {address && (
              <button type="button" className="self-start text-xs underline underline-offset-4" onClick={() => void disconnect().then(() => setVisible(true))}>
                {W.changeWallet}
              </button>
            )}
          </div>
        </li>
      </ol>
      {error && <Alert tone="danger">{error}</Alert>}
      {!connected && (
        <p className="text-xs text-muted-foreground">
          {W.noWallet}{" "}
          <a href="https://phantom.com/" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">Phantom</a>
          {" · "}
          <a href="https://solflare.com/" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">Solflare</a>
        </p>
      )}
      <p className="text-xs text-muted-foreground">{W.firstTime}</p>
      <p className="text-xs text-muted-foreground">{t.dash.seedWarning}</p>
    </div>
  );
}

export function VerifyEmail({ token }: { token: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [state, setState] = useState<"pending" | "done" | ApiErrorBody>("pending");
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    void api("/api/v1/auth/verify-email", { body: { token } }).then((r) => {
      setState(r.ok ? "done" : r.error);
      if (r.ok) router.refresh();
    });
  }, [token, router]);

  if (state === "pending") return <p className="text-sm text-muted-foreground">{t.auth.verifying}</p>;
  if (state === "done")
    return (
      <div className="flex flex-col gap-4">
        <Alert tone="success">{t.auth.verifyDone}</Alert>
        <ButtonLink href="/dashboard" size="lg">{t.common.dashboard}</ButtonLink>
      </div>
    );
  return <Alert tone="danger">{errorMessage(t, state.code, state.retryAfter)}</Alert>;
}

export function ResendVerificationButton() {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const [error, setError] = useState<ApiErrorBody | null>(null);
  const [done, setDone] = useState(false);
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={pending || done}
        onClick={() =>
          start(async () => {
            const r = await api("/api/v1/auth/resend-verification", { body: {} });
            if (!r.ok) return setError(r.error);
            setDone(true);
          })
        }
      >
        {done ? t.auth.resendDone : t.auth.resend}
      </Button>
      {error && <p className="text-xs text-danger">{errorMessage(t, error.code, error.retryAfter)}</p>}
    </div>
  );
}
