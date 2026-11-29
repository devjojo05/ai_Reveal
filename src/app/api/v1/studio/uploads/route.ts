import { apiError, authed } from "@/server/http";
import { MAX_UPLOAD_BYTES, saveUpload } from "@/server/storage/uploads";

/**
 * POST /api/v1/studio/uploads — téléverse une image (PNG, JPEG, GIF, WEBP ; 5 Mo max).
 * Corps : multipart/form-data (champ « file ») ou l'image brute. Réponse : { url } à
 * utiliser comme logo, bannière ou média.
 */
export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, req }) => {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_UPLOAD_BYTES + 64 * 1024) return apiError("file_too_large", 413);
  const type = req.headers.get("content-type") ?? "";
  let bytes: Uint8Array;
  if (type.startsWith("multipart/form-data")) {
    const file = (await req.formData()).get("file");
    if (!file || typeof file === "string") return apiError("file_missing", 422);
    bytes = new Uint8Array(await file.arrayBuffer());
  } else {
    bytes = new Uint8Array(await req.arrayBuffer());
  }
  return saveUpload(user.id, bytes);
});
