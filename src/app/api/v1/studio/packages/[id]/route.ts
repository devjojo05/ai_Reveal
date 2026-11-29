import { authed } from "@/server/http";
import { deletePackageVersion, getPackageForOwner } from "@/server/packages/packages";

/** GET /api/v1/studio/packages/:id — état d'un paquet : envoi, vérification automatique, décision. */
export const GET = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params }) => getPackageForOwner(user.id, params.id!));

/** DELETE /api/v1/studio/packages/:id — supprime une version jamais distribuée (envoi abandonné, refusée). */
export const DELETE = authed({ permission: "studio.access", apiKeyScope: "studio", write: true }, async ({ user, params }) => deletePackageVersion(user.id, params.id!));
