"use client";

import { useMemo, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { clusterApiUrl } from "@solana/web3.js";
import "@solana/wallet-adapter-react-ui/styles.css";

export type ClusterName = "devnet" | "testnet" | "mainnet-beta";

/**
 * Fournisseur de wallets Solana. Phantom, Solflare, Backpack… sont détectés
 * automatiquement via le standard « Wallet Standard » : aucune clé privée ne
 * transite par l'application, toutes les signatures se font dans le wallet.
 */
export function SolanaProvider({ cluster, rpcUrl, children }: { cluster: ClusterName; rpcUrl?: string; children: ReactNode }) {
  const endpoint = useMemo(() => rpcUrl || clusterApiUrl(cluster), [cluster, rpcUrl]);
  return (
    <ConnectionProvider endpoint={endpoint}>
      <WalletProvider wallets={[]} autoConnect>
        <WalletModalProvider>{children}</WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}

export const explorerTx = (sig: string, cluster: ClusterName) =>
  `https://explorer.solana.com/tx/${sig}${cluster === "mainnet-beta" ? "" : `?cluster=${cluster}`}`;
