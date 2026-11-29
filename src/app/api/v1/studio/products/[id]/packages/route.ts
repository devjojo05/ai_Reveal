import { authed } from "@/server/http";
import { createPackageVersion, listPackageVersions } from "@/server/packages/packages";

export const GET = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params }) => listPackageVersions(user.id, params.id!));

export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, body }) => createPackageVersion(user.id, params.id!, body));
