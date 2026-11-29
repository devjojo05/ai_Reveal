import { Buffer } from "buffer";
import { PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";

/**
 * Transaction de paiement d'une commande, identique côté navigateur (wallet) et côté serveur
 * (Solana Pay, QR mobile) : un virement par bénéficiaire (créateur, plateforme), la clé de
 * référence qui permet de retrouver le paiement on-chain, et un mémo lisible.
 */
export interface ExpectedPaymentView {
  currency: "SOL" | "USDC";
  mint: string | null;
  decimals: number;
  reference: string;
  memo: string;
  cluster: "devnet" | "testnet" | "mainnet-beta";
  transfers: { to: string; amount: string; role: "creator" | "platform" }[];
}

export const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

export function buildPaymentTransaction(payer: PublicKey, p: ExpectedPaymentView): Transaction {
  const tx = new Transaction();
  const reference = new PublicKey(p.reference);
  p.transfers.forEach((t, i) => {
    const to = new PublicKey(t.to);
    const amount = BigInt(t.amount);
    let ix: TransactionInstruction;
    if (p.currency === "SOL") {
      ix = SystemProgram.transfer({ fromPubkey: payer, toPubkey: to, lamports: amount });
    } else {
      const mint = new PublicKey(p.mint!);
      const src = getAssociatedTokenAddressSync(mint, payer);
      const dst = getAssociatedTokenAddressSync(mint, to);
      tx.add(createAssociatedTokenAccountIdempotentInstruction(payer, dst, to, mint));
      ix = createTransferCheckedInstruction(src, mint, dst, payer, amount, p.decimals);
    }
    // La clé de référence (non signataire) permet au serveur de retrouver ce paiement on-chain.
    if (i === 0) ix.keys.push({ pubkey: reference, isSigner: false, isWritable: false });
    tx.add(ix);
  });
  tx.add(new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(p.memo, "utf8") }));
  return tx;
}
