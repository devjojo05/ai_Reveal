import { z } from "zod";
import { apiError, authed } from "@/server/http";
import { getAllSettings, isSettingKey, setSetting } from "@/server/settings";

/** GET /api/v1/admin/settings — réglages de la plateforme (admins, session uniquement : jamais par clé API). */
export const GET = authed({ permission: "admin.access" }, async () => getAllSettings());

const patchSchema = z.object({ key: z.string(), value: z.unknown() });

/** PATCH /api/v1/admin/settings — { key, value } (super administrateur uniquement, audité). */
export const PATCH = authed({ permission: "admin.settings.write", elevated: true }, async ({ user, body }) => {
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success || !isSettingKey(parsed.data.key)) return apiError("unknown_setting", 422);
  try {
    const value = await setSetting(parsed.data.key, parsed.data.value, user.id);
    return { key: parsed.data.key, value };
  } catch (err) {
    if (err instanceof z.ZodError) return apiError("validation", 422);
    throw err;
  }
});
