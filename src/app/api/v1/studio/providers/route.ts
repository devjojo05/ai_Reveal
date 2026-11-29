import { authed } from "@/server/http";
import { db } from "@/server/db";

export const GET = authed({ permission: "studio.access", apiKeyScope: "studio" }, async () =>
  db.provider.findMany({
    where: { active: true },
    orderBy: { name: "asc" },
    select: { id: true, slug: true, name: true, kind: true, defaultModel: true, inputMicrosPerMTok: true, outputMicrosPerMTok: true },
  }),
);
