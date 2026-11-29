import { createPublicKey, verify as verifySignature } from "node:crypto";
import bs58 from "bs58";
import {
  Connection,
  Keypair,
  PublicKey,
  clusterApiUrl,
  type ParsedTransactionWithMeta,
} from "@solana/web3.js";
import { db } from "../db";
import { audit } from "../audit";
import { generateToken, hashToken } from "../crypto/tokens";
import { computeSplit } from "@/lib/money";
import { BillingError, fulfillOrder } from "../billing/orders";
import { brand } from "@/config/brand";

/**
 * Paiements Solana (SOL et USDC) — non custodial.
 *
 * L'acheteur signe dans SON wallet une transaction qui verse directement la
 * part du créateur à son adresse et la part de la plateforme (commission) à la
 * trésorerie. Le serveur ne détient aucune clé privée : il vérifie on-chain,
 * au niveau de confirmation « finalized », que les montants exacts ont été
 * reçus avant d'accorder l'accès. Jamais de seed phrase demandée.
 */

export type Cluster = "devnet" | "testnet" | "mainnet-beta";

export const USDC_MINTS: Record<Cluster, string> = {
  devnet: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
  testnet: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
  "mainnet-beta": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
};

export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

export function solanaConfig() {
  const cluster = (process.env.NEXT_PUBLIC_SOLANA_CLUSTER as Cluster) || "devnet";
  return {
    cluster,
    rpcUrl: process.env.SOLANA_RPC_URL || clusterApiUrl(cluster),
    treasury: process.env.PLATFORM_TREASURY_ADDRESS || "",
    usdcMint: process.env.USDC_MINT || USDC_MINTS[cluster],
  };
}

export const solanaConfigured = () => isValidAddress(solanaConfig().treasury);

export function isValidAddress(address: string | null | undefined): boolean {
  if (!address) return false;
  try {
    return PublicKey.isOnCurve(new PublicKey(address).toBytes());
  } catch {
    return false;
  }
}

let connection: Connection | null = null;
export function getConnection(): Connection {
  connection ??= new Connection(solanaConfig().rpcUrl, "confirmed");
  return connection;
}

export interface ExpectedPayment {
  currency: "SOL" | "USDC";
  mint: string | null;
  decimals: number;
  reference: string;
  memo: string;
  transfers: { to: string; amount: string; role: "creator" | "platform" }[];
  cluster: Cluster;
}

/** Prépare (ou relit) les instructions de paiement d'une commande Solana. */
export async function prepareSolanaPayment(orderId: string, buyerId: string): Promise<ExpectedPayment> {
  if (!solanaConfigured()) throw new BillingError("solana_not_configured", 503);
  const order = await db.order.findUnique({ where: { id: orderId }, include: { creator: true } });
  if (!order || order.buyerId !== buyerId) throw new BillingError("order_not_found", 404);
  if (order.provider !== "SOLANA") throw new BillingError("wrong_provider");
  if (order.status !== "PENDING") throw new BillingError("order_not_payable", 409);
  if (order.expected && order.solanaReference) return order.expected as unknown as ExpectedPayment;

  const cfg = solanaConfig();
  if (!isValidAddress(order.creator.payoutWallet)) throw new BillingError("creator_wallet_missing");
  const creatorAffBps = order.referrerId && order.creator.affiliateEnabled ? order.creator.affiliateBps : 0;
  const split = computeSplit({ gross: order.total, commissionBps: order.commissionBps, creatorAffiliateBps: creatorAffBps });
  const reference = Keypair.generate().publicKey.toBase58();
  const expected: ExpectedPayment = {
    currency: order.currency as "SOL" | "USDC",
    mint: order.currency === "USDC" ? cfg.usdcMint : null,
    decimals: order.currency === "USDC" ? 6 : 9,
    reference,
    memo: `${brand.name}:${order.id}`,
    cluster: cfg.cluster,
    transfers: [
      { to: order.creator.payoutWallet!, amount: split.creatorNet.toString(), role: "creator" },
      { to: cfg.treasury, amount: (order.total - split.creatorNet).toString(), role: "platform" },
    ].filter((t) => t.amount !== "0") as ExpectedPayment["transfers"],
  };
  await db.order.update({ where: { id: order.id }, data: { solanaReference: reference, expected: expected as never } });
  return expected;
}

/* ─── Vérification on-chain (fonction pure, testée) ────────────────── */

export type VerifyResult = { ok: true; fee: bigint } | { ok: false; reason: string };

function keyList(tx: ParsedTransactionWithMeta): string[] {
  return tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
}

/** Vérifie qu'une transaction finalisée satisfait exactement le paiement attendu. */
export function verifyPaymentTransaction(tx: ParsedTransactionWithMeta | null, expected: ExpectedPayment): VerifyResult {
  if (!tx || !tx.meta) return { ok: false, reason: "transaction_not_found" };
  if (tx.meta.err) return { ok: false, reason: "transaction_failed" };
  const keys = keyList(tx);
  if (!keys.includes(expected.reference)) return { ok: false, reason: "reference_missing" };

  for (const t of expected.transfers) {
    const want = BigInt(t.amount);
    let received = 0n;
    if (expected.currency === "SOL") {
      const i = keys.indexOf(t.to);
      if (i < 0) return { ok: false, reason: `recipient_missing:${t.role}` };
      received = BigInt(tx.meta.postBalances[i] ?? 0) - BigInt(tx.meta.preBalances[i] ?? 0);
    } else {
      const sum = (list: typeof tx.meta.postTokenBalances) =>
        (list ?? [])
          .filter((b) => b.owner === t.to && b.mint === expected.mint)
          .reduce((acc, b) => acc + BigInt(b.uiTokenAmount.amount), 0n);
      received = sum(tx.meta.postTokenBalances) - sum(tx.meta.preTokenBalances);
    }
    if (received < want) return { ok: false, reason: `amount_insufficient:${t.role}` };
  }
  return { ok: true, fee: BigInt(tx.meta.fee) };
}

export type ConfirmOutcome =
  | { status: "paid"; orderId: string }
  | { status: "confirming" }
  | { status: "invalid"; reason: string };

export interface SolanaDeps {
  getTransaction: (signature: string, commitment: "finalized" | "confirmed") => Promise<ParsedTransactionWithMeta | null>;
  signaturesFor: (reference: string) => Promise<string[]>;
}

const liveDeps: SolanaDeps = {
  getTransaction: (sig, commitment) => getConnection().getParsedTransaction(sig, { commitment, maxSupportedTransactionVersion: 0 }),
  signaturesFor: async (reference) =>
    (await getConnection().getSignaturesForAddress(new PublicKey(reference), { limit: 20 }, "finalized"))
      .filter((s) => !s.err)
      .map((s) => s.signature),
};

/**
 * Confirme le paiement d'une commande à partir d'une signature. Tant que la
 * transaction n'est pas finalisée, la réponse est « confirming » : l'accès
 * n'est JAMAIS accordé avant confirmation effective.
 */
export async function confirmSolanaPayment(orderId: string, signature: string, deps: SolanaDeps = liveDeps): Promise<ConfirmOutcome> {
  const order = await db.order.findUnique({ where: { id: orderId } });
  if (!order || order.provider !== "SOLANA") throw new BillingError("order_not_found", 404);
  if (order.status === "PAID") return { status: "paid", orderId };
  if (!order.expected) throw new BillingError("payment_not_prepared");
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature)) return { status: "invalid", reason: "bad_signature" };
  const reused = await db.order.findUnique({ where: { providerRef: signature } });
  if (reused && reused.id !== orderId) return { status: "invalid", reason: "signature_already_used" };

  const expected = order.expected as unknown as ExpectedPayment;
  const finalized = await deps.getTransaction(signature, "finalized");
  if (!finalized) {
    const seen = await deps.getTransaction(signature, "confirmed");
    return seen && !seen.meta?.err ? { status: "confirming" } : { status: "invalid", reason: "transaction_not_found" };
  }
  const check = verifyPaymentTransaction(finalized, expected);
  if (!check.ok) return { status: "invalid", reason: check.reason };

  // Les frais réseau sont payés en SOL par l'acheteur en plus du prix : rien n'est retenu au créateur.
  await fulfillOrder(orderId, { providerRef: signature, networkFee: 0n, paidAt: finalized.blockTime ? new Date(finalized.blockTime * 1000) : new Date() });
  return { status: "paid", orderId };
}

/** Rattrapage (worker) : retrouve les paiements par leur clé de référence si le client a fermé la page. */
export async function reconcilePendingSolanaOrders(deps: SolanaDeps = liveDeps): Promise<number> {
  if (!solanaConfigured()) return 0;
  const pending = await db.order.findMany({
    where: { provider: "SOLANA", status: { in: ["PENDING", "EXPIRED"] }, solanaReference: { not: null }, createdAt: { gt: new Date(Date.now() - 7 * 86_400_000) } },
    take: 50,
  });
  let paid = 0;
  for (const o of pending) {
    for (const sig of await deps.signaturesFor(o.solanaReference!)) {
      const r = await confirmSolanaPayment(o.id, sig, deps);
      if (r.status === "paid") {
        paid++;
        break;
      }
    }
  }
  return paid;
}

/** Vérifie une commande précise par sa clé de référence (paiement par QR : l'app interroge jusqu'à la finalisation). */
export async function reconcileOrder(orderId: string, deps: SolanaDeps = liveDeps): Promise<ConfirmOutcome | null> {
  const order = await db.order.findUnique({ where: { id: orderId } });
  if (!order || order.provider !== "SOLANA" || !order.solanaReference) return null;
  if (order.status === "PAID") return { status: "paid", orderId };
  if (order.status !== "PENDING" || !solanaConfigured()) return null;
  let last: ConfirmOutcome | null = null;
  for (const sig of await deps.signaturesFor(order.solanaReference)) {
    last = await confirmSolanaPayment(order.id, sig, deps);
    if (last.status === "paid") return last;
  }
  return last;
}

/* ─── Liaison de wallet (preuve de propriété par signature) ─────────── */

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function verifyWalletSignature(address: string, message: string, signatureB58: string): boolean {
  try {
    const pub = new PublicKey(address).toBytes();
    const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(pub)]), format: "der", type: "spki" });
    return verifySignature(null, Buffer.from(message, "utf8"), key, Buffer.from(bs58.decode(signatureB58)));
  } catch {
    return false;
  }
}

export const walletMessage = (address: string, nonce: string) =>
  `${brand.name} — liaison de wallet\n\nAdresse : ${address}\nNonce : ${nonce}\n\nCette signature ne déclenche aucune transaction et ne coûte rien.`;

export async function createWalletChallenge(userId: string, address: string) {
  if (!isValidAddress(address)) throw new BillingError("invalid_address");
  const nonce = generateToken(16);
  await db.authToken.create({
    data: { userId, purpose: "WALLET_NONCE", tokenHash: hashToken(nonce), payload: { address }, expiresAt: new Date(Date.now() + 10 * 60_000) },
  });
  return { nonce, message: walletMessage(address, nonce) };
}

export async function linkWallet(userId: string, address: string, nonce: string, signature: string) {
  const { count } = await db.authToken.updateMany({
    where: { tokenHash: hashToken(nonce), userId, purpose: "WALLET_NONCE", usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  if (count !== 1) throw new BillingError("nonce_invalid");
  const token = await db.authToken.findUniqueOrThrow({ where: { tokenHash: hashToken(nonce) } });
  if ((token.payload as { address?: string } | null)?.address !== address) throw new BillingError("nonce_invalid");
  if (!verifyWalletSignature(address, walletMessage(address, nonce), signature)) throw new BillingError("signature_invalid");
  const existing = await db.walletLink.findUnique({ where: { address } });
  if (existing && existing.userId !== userId) throw new BillingError("wallet_linked_elsewhere", 409);
  const link = await db.walletLink.upsert({
    where: { address },
    create: { userId, address, verifiedAt: new Date() },
    update: { verifiedAt: new Date() },
  });
  await audit({ action: "wallet.linked", actorId: userId, targetType: "wallet", targetId: address });
  if (!existing) {
    const { notifySecurity } = await import("../security-notify");
    await notifySecurity(userId, "wallet_linked", address);
  }
  return link;
}
