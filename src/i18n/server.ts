import { cookies, headers } from "next/headers";
import { dictionaries, isLocale, LOCALE_COOKIE, negotiateLocale, type Locale } from "./index";

/** Langue de la requête : cookie de préférence, sinon Accept-Language, sinon français. */
export async function getLocale(): Promise<Locale> {
  const fromCookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(fromCookie)) return fromCookie;
  return negotiateLocale((await headers()).get("accept-language"));
}

export async function getDictionary() {
  const locale = await getLocale();
  return { locale, t: dictionaries[locale] };
}

export type Theme = "dark" | "light";
export const THEME_COOKIE = "theme";

export async function getTheme(): Promise<Theme> {
  // Clair par défaut ; le mode sombre reste disponible (bouton dans l'en-tête).
  return (await cookies()).get(THEME_COOKIE)?.value === "dark" ? "dark" : "light";
}
