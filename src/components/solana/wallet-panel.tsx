"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import bs58 from "bs58";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletButton } from "@/components/solana/wallet-button";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { useI18n } from "@/i18n/client";
import { api, errorMessage } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/primitives";

/** Connexion du wallet, soldes réels lus sur la blockchain, liaison au compte par signature. */
export function WalletPanel({ usdcMint, linked }: { usdcMint: string; linked: string[] }) {
  const { t } = useI18n();
  const D = t.dash;
  const router = useRouter();
  const { connection } = useConnection();
  const { publicKey, signMessage } = useWallet();
  const [sol, setSol] = useState<number | null>(null);
  const [usdc, setUsdc] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!publicKey) return;
    let live = true;
    void (async () => {
      try {
        const lamports = await connection.getBalance(publicKey, "confirmed");
        const tokens = await connection.getParsedTokenAccountsByOwner(publicKey, { mint: new PublicKey(usdcMint) });
        const amount = tokens.value.reduce((n, a) => n + Number(a.account.data.parsed.info.tokenAmount.uiAmount ?? 0), 0);
        if (live) {
          setSol(lamports / LAMPORTS_PER_SOL);
          setUsdc(amount);
        }
      } catch {
        if (live) setSol(null);
      }
    })();
    return () => {
      live = false;
    };
  }, [publicKey, connection, usdcMint]);

  const address = publicKey?.toBase58();
  const isLinked = address ? linked.includes(address) : false;

  const link = () =>
    start(async () => {
      if (!address || !signMessage) return;
      setMsg(null);
      const challenge = await api<{ nonce: string; message: string }>("/api/v1/me/wallets", { body: { address } });
      if (!challenge.ok) return setMsg({ ok: false, text: errorMessage(t, challenge.error.code) });
      try {
        const sig = await signMessage(new TextEncoder().encode(challenge.data.message));
        const r = await api("/api/v1/me/wallets", { body: { address, nonce: challenge.data.nonce, signature: bs58.encode(sig) } });
        setMsg(r.ok ? { ok: true, text: D.linked } : { ok: false, text: errorMessage(t, r.error.code) });
        if (r.ok) router.refresh();
      } catch (e) {
        setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
      }
    });

  return (
    <div className="flex flex-col gap-4">
      <WalletButton />
      {address && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Adresse</dt>
          <dd className="break-all font-mono text-xs">{address}</dd>
          <dt className="text-muted-foreground">{D.balance} SOL</dt>
          <dd className="tabular-nums">{sol == null ? "…" : sol.toLocaleString(undefined, { maximumFractionDigits: 6 })}</dd>
          <dt className="text-muted-foreground">{D.balance} USDC</dt>
          <dd className="tabular-nums">{usdc == null ? "…" : usdc.toLocaleString(undefined, { maximumFractionDigits: 2 })}</dd>
        </dl>
      )}
      {address && !isLinked && (
        <div className="flex flex-col items-start gap-1">
          <Button size="sm" variant="outline" onClick={link} disabled={pending || !signMessage}>{D.linkWallet}</Button>
          <p className="text-xs text-muted-foreground">{D.linkHint}</p>
        </div>
      )}
      {msg && <Alert tone={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
    </div>
  );
}
