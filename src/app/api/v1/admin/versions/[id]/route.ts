import { z } from "zod";
import { authed } from "@/server/http";
import { setManualVerification } from "@/server/packages/review";

const schema = z.object({ verified: z.boolean() });

/** POST /api/v1/admin/versions/:id — { verified } : vérification manuelle d'une version publiée (badge vert ou orange). */
export const POST = authed({ permission: "admin.access", elevated: true }, async ({ user, params, body }) => setManualVerification(user.id, params.id!, schema.parse(body).verified));
