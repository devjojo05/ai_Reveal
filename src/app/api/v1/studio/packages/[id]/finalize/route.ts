import { authed } from "@/server/http";
import { finalizePackage } from "@/server/packages/packages";

export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params }) => finalizePackage(user.id, params.id!));
