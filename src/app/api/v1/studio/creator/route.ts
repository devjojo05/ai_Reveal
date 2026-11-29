import { authed, requireElevated } from "@/server/http";
import { becomeCreator, updateCreatorProfile } from "@/server/studio/studio";

/** POST /api/v1/studio/creator — { handle, displayName } : ouvre le compte vendeur. */
export const POST = authed({ apiKeyScope: "studio" }, async ({ user, body }) => becomeCreator(user.id, body));

/**
 * PATCH /api/v1/studio/creator — profil et boutique (bio, logo, bannière, wallet de réception…).
 * Le wallet de réception reçoit l'argent des ventes : le changer exige une session confirmée par une
 * signature récente du wallet (jamais une clé API), et ce doit être un wallet lié au compte.
 */
export const PATCH = authed({ permission: "studio.access", apiKeyScope: "studio" }, async (a) => {
  if (a.body && typeof a.body === "object" && "payoutWallet" in a.body) requireElevated(a);
  return updateCreatorProfile(a.user.id, a.body);
});
