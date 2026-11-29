import { authed } from "@/server/http";
import { finalizePackage } from "@/server/packages/packages";

/** POST /api/v1/studio/packages/:id/finalize — tous les fichiers sont envoyés : lance les contrôles automatiques. */
export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params }) => finalizePackage(user.id, params.id!));
