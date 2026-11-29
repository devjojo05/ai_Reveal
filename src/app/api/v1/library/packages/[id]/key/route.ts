import { z } from "zod";
import { authed } from "@/server/http";
import { issueKey } from "@/server/packages/library";

/** POST /api/v1/library/packages/:id/key — { deviceId } → clé de contenu chiffrée pour l'appareil + licence signée. */
export const POST = authed({ apiKeyScope: "library" }, async ({ user, params, body }) => {
  const { deviceId } = z.object({ deviceId: z.string().min(1).max(40) }).parse(body);
  return issueKey(user.id, deviceId, params.id!);
});
