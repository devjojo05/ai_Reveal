import { apiError, authed } from "@/server/http";
import { db } from "@/server/db";
import { audit } from "@/server/audit";

export const DELETE = authed({ elevated: true }, async ({ user, params }) => {
  const link = await db.walletLink.findUnique({ where: { id: params.id! } });
  if (!link || link.userId !== user.id) return apiError("not_found", 404);
  if ((await db.walletLink.count({ where: { userId: user.id } })) <= 1) return apiError("last_wallet", 409);
  const creator = await db.creatorProfile.findUnique({ where: { userId: user.id }, select: { payoutWallet: true } });
  if (creator?.payoutWallet === link.address) return apiError("wallet_is_payout", 409);
  await db.walletLink.delete({ where: { id: link.id } });
  await audit({ action: "wallet.unlinked", actorId: user.id, targetType: "wallet", targetId: link.address });
  return { removed: true };
});
