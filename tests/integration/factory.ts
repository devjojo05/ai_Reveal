import { db } from "@/server/db";
import { encryptSecret } from "@/server/crypto/secrets";
import { Keypair, PublicKey } from "@solana/web3.js";
import { generateKeyPairSync, sign as edSign } from "node:crypto";
import bs58 from "bs58";

let n = 0;
const uid = () => `${Date.now().toString(36)}${(++n).toString(36)}`;

export async function makeUser(opts: { verified?: boolean; roles?: ("USER" | "CREATOR" | "ADMIN" | "SUPER_ADMIN")[] } = {}) {
  const id = uid();
  return db.user.create({
    data: {
      email: `u${id}@example.com`,
      displayName: `User ${id}`,
      emailVerifiedAt: opts.verified === false ? null : new Date(),
      roles: { create: (opts.roles ?? ["USER"]).map((role) => ({ role })) },
    },
  });
}

export async function makeCreator(opts: { wallet?: boolean } = { wallet: true }) {
  const user = await makeUser({ roles: ["USER", "CREATOR"] });
  const creator = await db.creatorProfile.create({
    data: {
      userId: user.id,
      handle: `c${uid()}`.slice(0, 20),
      displayName: "Creator",
      payoutWallet: opts.wallet ? Keypair.generate().publicKey.toBase58() : null,
    },
  });
  return { user, creator };
}

export async function makeProduct(creatorId: string, opts: { baseUrl?: string; kind?: "OPENAI_COMPATIBLE" | "HTTP_WEBHOOK"; secret?: string; status?: "PUBLISHED" | "DRAFT" } = {}) {
  const connector = await db.connector.create({
    data: {
      creatorId,
      name: "Conn",
      kind: opts.kind ?? "OPENAI_COMPATIBLE",
      baseUrl: opts.baseUrl ?? "http://127.0.0.1:9/v1",
      model: "test-model",
      secretEncrypted: opts.secret ? encryptSecret(opts.secret) : null,
      timeoutMs: 5000,
    },
  });
  const product = await db.product.create({
    data: {
      creatorId,
      slug: `p-${uid()}`,
      name: "Produit test",
      tagline: "Une IA de test",
      description: "Description suffisamment longue pour un produit de test.",
      type: "CHATBOT",
      status: opts.status ?? "PUBLISHED",
      publishedAt: new Date(),
    },
  });
  const version = await db.productVersion.create({
    data: { productId: product.id, version: "1.0", connectorId: connector.id, status: "ACTIVE", config: { systemPrompt: "Tu es un test." } },
  });
  await db.product.update({ where: { id: product.id }, data: { activeVersionId: version.id } });
  return { product, connector, version };
}

export async function makePlan(productId: string, over: Partial<Parameters<typeof db.plan.create>[0]["data"]> = {}) {
  return db.plan.create({
    data: {
      productId,
      name: "Pro",
      kind: "ONE_TIME",
      currency: "USDC",
      priceAmount: 1000n,
      requestQuota: 100,
      ...over,
    } as Parameters<typeof db.plan.create>[0]["data"],
  });
}

/** Wallet de test : vraie paire de clés ed25519 (comme Phantom), signature de messages en base58. */
export function makeWallet() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const address = new PublicKey(publicKey.export({ format: "der", type: "spki" }).subarray(-32)).toBase58();
  return { address, sign: (message: string) => bs58.encode(edSign(null, Buffer.from(message, "utf8"), privateKey)) };
}

/** Connexion complète par wallet (défi + signature) ; renvoie la session ouverte. */
export async function walletLogin(wallet = makeWallet(), ctx: { clientKey: string } = { clientKey: `k-${uid()}` }) {
  const { walletChallenge, walletSignIn } = await import("@/server/auth/service");
  const c = await walletChallenge(wallet.address, ctx);
  const r = await walletSignIn({ address: wallet.address, nonce: c.nonce, signature: wallet.sign(c.message) }, ctx);
  return { ...r, wallet };
}
