import { authed } from "@/server/http";
import { productUsage } from "@/server/studio/studio";

export const GET = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, params, req }) =>
  productUsage(user.id, params.id!, Number(req.nextUrl.searchParams.get("limit") ?? 50) || 50),
);
