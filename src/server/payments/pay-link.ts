import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../env";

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
    solanaPayUrl: `solana:${encodeURIComponent(request)}`,
    mobileReachable: base.startsWith("https://"),
  };
}
