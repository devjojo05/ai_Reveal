import { z } from "zod";
import { authed, requireElevated } from "@/server/http";
import { createWalletChallenge, linkWallet } from "@/server/payments/solana";

export const POST = authed(null, async (a) => {
  const { user, body } = a;
  const b = z.object({ address: z.string().min(32).max(50), nonce: z.string().optional(), signature: z.string().optional() }).parse(body);
  if (!b.nonce || !b.signature) return createWalletChallenge(user.id, b.address);
  requireElevated(a);
  return linkWallet(user.id, b.address, b.nonce, b.signature);
});
