import { cookies } from "next/headers";
import { z } from "zod";
import { apiError, assertSameOrigin, ok, readJson, route } from "@/server/http";
import { db } from "@/server/db";
import { getCurrentUser } from "@/server/auth/current";
import { LOCALE_COOKIE, LOCALES } from "@/i18n";
import { THEME_COOKIE } from "@/i18n/server";

const schema = z.object({ locale: z.enum(LOCALES).optional(), theme: z.enum(["dark", "light"]).optional() });

/** POST /api/v1/preferences — { locale?, theme? } : langue et thème de l'interface. */
export const POST = route(async (req) => {
  assertSameOrigin(req);
  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success) return apiError("validation", 422);
  const store = await cookies();
  const opts = { path: "/", sameSite: "lax" as const, maxAge: 60 * 60 * 24 * 365 };
  if (parsed.data.locale) {
    store.set(LOCALE_COOKIE, parsed.data.locale, opts);
    const user = await getCurrentUser();
    if (user) await db.user.update({ where: { id: user.id }, data: { locale: parsed.data.locale } });
  }
  if (parsed.data.theme) store.set(THEME_COOKIE, parsed.data.theme, opts);
  return ok(parsed.data);
});
