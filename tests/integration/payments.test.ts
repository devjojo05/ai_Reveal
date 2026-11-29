import { beforeAll, describe, expect, it } from "vitest";
import { Keypair, PublicKey, type ParsedTransactionWithMeta } from "@solana/web3.js";
import { db } from "@/server/db";
import { createOrder } from "@/server/billing/orders";
import { confirmSolanaPayment, prepareSolanaPayment, verifyPaymentTransaction, verifyWalletSignature, walletMessage, type ExpectedPayment } from "@/server/payments/solana";
import { balancesFor } from "@/server/billing/ledger";
import { usableEntitlements } from "@/server/billing/entitlements";
import { makeCreator, makePlan, makeProduct, makeUser } from "./factory";
import { sign as edSign, generateKeyPairSync } from "node:crypto";
import bs58 from "bs58";

beforeAll(() => {
  process.env.PLATFORM_TREASURY_ADDRESS = Keypair.generate().publicKey.toBase58();
});

/* ─── Solana ─────────────────────────────────────────────────────── */

function fakeTx(keys: string[], pre: number[], post: number[], extra: Partial<ParsedTransactionWithMeta["meta"]> = {}): ParsedTransactionWithMeta {
  return {
    slot: 1,
    blockTime: Math.floor(Date.now() / 1000),
    transaction: { signatures: ["s"], message: { accountKeys: keys.map((k) => ({ pubkey: new PublicKey(k), signer: false, writable: true })), instructions: [], recentBlockhash: "x" } },
    meta: { err: null, fee: 5000, preBalances: pre, postBalances: post, preTokenBalances: [], postTokenBalances: [], innerInstructions: [], logMessages: [], ...extra },
  } as unknown as ParsedTransactionWithMeta;
}

describe("paiements Solana", () => {
  it("vérifie montants, destinataires et clé de référence", () => {
    const [payer, creator, treasury, reference] = [0, 1, 2, 3].map(() => Keypair.generate().publicKey.toBase58()) as [string, string, string, string];
    const expected: ExpectedPayment = {
      currency: "SOL", mint: null, decimals: 9, reference, memo: "m", cluster: "devnet",
      transfers: [{ to: creator, amount: "900", role: "creator" }, { to: treasury, amount: "100", role: "platform" }],
    };
    const keys = [payer, creator, treasury, reference];
    expect(verifyPaymentTransaction(fakeTx(keys, [5000, 0, 0, 0], [0, 900, 100, 0]), expected)).toEqual({ ok: true, fee: 5000n });
    expect(verifyPaymentTransaction(fakeTx(keys, [5000, 0, 0, 0], [0, 899, 101, 0]), expected)).toEqual({ ok: false, reason: "amount_insufficient:creator" });
    expect(verifyPaymentTransaction(fakeTx([payer, creator, treasury], [5000, 0, 0], [0, 900, 100]), expected)).toEqual({ ok: false, reason: "reference_missing" });
    expect(verifyPaymentTransaction(fakeTx(keys, [0, 0, 0, 0], [0, 900, 100, 0], { err: { InstructionError: [0, "x"] } } as never), expected).ok).toBe(false);
    expect(verifyPaymentTransaction(null, expected)).toEqual({ ok: false, reason: "transaction_not_found" });
  });

  it("vérifie les transferts USDC par propriétaire et par mint", () => {
    const [creator, treasury, reference, mint] = [0, 1, 2, 3].map(() => Keypair.generate().publicKey.toBase58()) as [string, string, string, string];
    const expected: ExpectedPayment = { currency: "USDC", mint, decimals: 6, reference, memo: "m", cluster: "devnet", transfers: [{ to: creator, amount: "9000000", role: "creator" }] };
    const bal = (owner: string, amount: string, m = mint) => ({ accountIndex: 0, mint: m, owner, uiTokenAmount: { amount, decimals: 6, uiAmount: null, uiAmountString: "" } });
    const ok = fakeTx([reference], [0], [0], { preTokenBalances: [bal(creator, "0")], postTokenBalances: [bal(creator, "9000000")] } as never);
    expect(verifyPaymentTransaction(ok, expected).ok).toBe(true);
    const wrongMint = fakeTx([reference], [0], [0], { preTokenBalances: [], postTokenBalances: [bal(creator, "9000000", Keypair.generate().publicKey.toBase58())] } as never);
    expect(verifyPaymentTransaction(wrongMint, expected)).toEqual({ ok: false, reason: "amount_insufficient:creator" });
  });

  it("n'accorde l'accès qu'après finalisation, avec les bons montants", async () => {
    const { creator } = await makeCreator({ wallet: true });
    const { product } = await makeProduct(creator.id);
    const plan = await makePlan(product.id, { currency: "SOL", priceAmount: 1_000_000_000n });
    const buyer = await makeUser();
    const order = await createOrder(buyer.id, { planId: plan.id, provider: "SOLANA" });
    const expected = await prepareSolanaPayment(order.id, buyer.id);
    expect(expected.transfers.map((t) => t.amount)).toEqual(["900000000", "100000000"]);

    const keys = [Keypair.generate().publicKey.toBase58(), expected.transfers[0]!.to, expected.transfers[1]!.to, expected.reference];
    const good = fakeTx(keys, [2e9, 0, 0, 0], [1e9 - 5000, 9e8, 1e8, 0]);
    const sig = bs58.encode(Buffer.alloc(64, 7));

    const pending = { getTransaction: async (_s: string, c: string) => (c === "finalized" ? null : good), signaturesFor: async () => [] };
    expect(await confirmSolanaPayment(order.id, sig, pending)).toEqual({ status: "confirming" });
    expect(await usableEntitlements(buyer.id, product.id)).toHaveLength(0);

    const final = { getTransaction: async () => good, signaturesFor: async () => [] };
    expect(await confirmSolanaPayment(order.id, sig, final)).toEqual({ status: "paid", orderId: order.id });
    expect(await usableEntitlements(buyer.id, product.id)).toHaveLength(1);

    // La même signature ne peut pas payer une autre commande.
    const other = await createOrder((await makeUser()).id, { planId: plan.id, provider: "SOLANA" });
    await prepareSolanaPayment(other.id, other.buyerId);
    expect(await confirmSolanaPayment(other.id, sig, final)).toEqual({ status: "invalid", reason: "signature_already_used" });
  });

  it("vérifie la signature ed25519 d'un wallet", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
    const address = new PublicKey(raw).toBase58();
    const msg = walletMessage(address, "nonce123");
    const sig = bs58.encode(edSign(null, Buffer.from(msg), privateKey));
    expect(verifyWalletSignature(address, msg, sig)).toBe(true);
    expect(verifyWalletSignature(address, msg + "x", sig)).toBe(false);
  });
});
