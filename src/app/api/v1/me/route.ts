import { authed } from "@/server/http";

/** GET /api/v1/me — utilisateur connecté (session ou clé API, quel que soit son périmètre). */
export const GET = authed({ apiKeyScope: "any" }, async ({ user }) => user);
