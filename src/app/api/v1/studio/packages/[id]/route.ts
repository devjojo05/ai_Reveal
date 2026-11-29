import { authed } from "@/server/http";
import { deletePackageVersion, getPackageForOwner } from "@/server/packages/packages";

export const GET = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params }) => getPackageForOwner(user.id, params.id!));

export const DELETE = authed({ permission: "studio.access", apiKeyScope: "studio", write: true }, async ({ user, params }) => deletePackageVersion(user.id, params.id!));
