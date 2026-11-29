import { apiError, authed } from "@/server/http";
import { appendUpload } from "@/server/packages/packages";

/**
 * PUT /api/v1/studio/packages/:id/files/:fileId — envoi d'un morceau du fichier chiffré (64 Mo au plus).
 * En-tête `x-upload-offset` : position du morceau, égale à la quantité déjà reçue (reprise après coupure).
 */
export const PUT = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, req }) => {
  const offset = req.headers.get("x-upload-offset");
  if (!offset || !/^\d{1,15}$/.test(offset)) return apiError("upload_part_invalid", 400);
  return appendUpload(user.id, params.id!, params.fileId!, BigInt(offset), req.body, Number(req.headers.get("content-length") ?? 0));
});
