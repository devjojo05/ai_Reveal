import { authed } from "@/server/http";
import { createPackageVersion, listPackageVersions } from "@/server/packages/packages";

/** GET /api/v1/studio/products/:id/packages — versions d'une IA locale : décision, badge, installations. */
export const GET = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params }) => listPackageVersions(user.id, params.id!));

/**
 * POST /api/v1/studio/products/:id/packages — nouvelle version d'une IA locale :
 * { version, changelog?, runtime, config, contentKey, files: [...], replace? } (fichiers déjà chiffrés sur le poste du développeur).
 */
export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => createPackageVersion(user.id, params.id!, body));
