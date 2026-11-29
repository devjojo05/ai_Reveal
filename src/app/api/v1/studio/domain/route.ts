import { z } from "zod";
import { authed } from "@/server/http";
import { setCustomDomain, verifyCustomDomain } from "@/server/studio/studio";

/** POST /api/v1/studio/domain — { domain | null } ou { verify: true }. */
export const POST = authed({ permission: "studio.access", apiKeyScope: "studio" }, async ({ user, body }) => {
  const b = z.object({ domain: z.string().max(253).nullable().optional(), verify: z.boolean().optional() }).parse(body);
  return b.verify ? verifyCustomDomain(user.id) : setCustomDomain(user.id, b.domain ?? null);
});
