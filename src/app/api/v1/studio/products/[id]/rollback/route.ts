import { z } from "zod";
import { authed } from "@/server/http";
import { activatePackageVersion } from "@/server/packages/packages";

const schema = z.object({ version: z.string().trim().regex(/^\d+\.\d+(\.\d+)?$/) });

export const POST = authed({ permission: "studio.access", apiKeyScope: "studio", write: true }, async ({ user, params, body }) => activatePackageVersion(user.id, params.id!, schema.parse(body).version));
