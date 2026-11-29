"use client";

import { BaseWalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useI18n } from "@/i18n/client";

const LABELS = {
  fr: {
    "change-wallet": "Changer de wallet",
    connecting: "Connexion…",
    "copy-address": "Copier l'adresse",
    copied: "Copiée",
    disconnect: "Déconnecter",
    "has-wallet": "Connecter",
    "no-wallet": "Choisir un wallet",
  },
  en: {
    "change-wallet": "Change wallet",
    connecting: "Connecting…",
    "copy-address": "Copy address",
    copied: "Copied",
    disconnect: "Disconnect",
    "has-wallet": "Connect",
    "no-wallet": "Select a wallet",
  },
} as const;

/** Bouton de sélection / connexion du wallet, traduit (Phantom, Solflare… détectés automatiquement). */
export function WalletButton() {
  const { locale } = useI18n();
  return <BaseWalletMultiButton labels={LABELS[locale]} />;
}
