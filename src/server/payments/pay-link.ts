import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../env";

/**
 * Liens de paiement d'une commande, pour l'app de bureau : page du navigateur (wallet Phantom,
 * Solflare…) ou QR Solana Pay (wallet mobile). Le jeton est un HMAC de l'identifiant de commande :
 * impossible à deviner, sans rien stocker. Il ne permet que de payer cette commande, jamais d'agir
 * sur le compte ; le paiement lui-même exige la signature du wallet.
 */

const secret = () => createHash("sha256").update(`pay-link:${env().ENCRYPTION_KEY}`).digest();

export function payToken(orderId: string): string {
  return createHmac("sha256", secret()).update(orderId).digest("base64url").slice(0, 32);
}

export function verifyPayToken(orderId: string, token: unknown): boolean {
  if (typeof token !== "string" || token.length !== 32) return false;
  const a = Buffer.from(payToken(orderId));
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function payLinks(orderId: string) {
  const base = env().APP_URL;
  const t = payToken(orderId);
  const request = `${base}/api/v1/solana-pay/${orderId}?t=${t}`;
  return {
    browserUrl: `${base}/pay/${orderId}?t=${t}`,
    /** URL Solana Pay (« transaction request ») : le wallet mobile récupère la transaction à signer. */
    solanaPayUrl: `solana:${encodeURIComponent(request)}`,
    /** Le QR mobile ne fonctionne que si le serveur est joignable depuis Internet en https. */
    mobileReachable: base.startsWith("https://"),
  };
}
