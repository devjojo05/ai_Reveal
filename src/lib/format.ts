import { format, intlLocale, type Dictionary, type Locale } from "@/i18n";
import { formatAmount, isCurrency } from "./money";

/** Formate un montant stocké (BigInt ou chaîne) dans sa devise. */
export function money(amount: bigint | string | number, currency: string, locale: Locale): string {
  const v = typeof amount === "bigint" ? amount : BigInt(amount);
  return isCurrency(currency) ? formatAmount(v, currency, intlLocale(locale)) : `${v} ${currency}`;
}

export interface PlanPriceLike {
  kind: string;
  priceAmount: bigint | string;
  currency: string;
  interval?: string | null;
  unitName?: string;
}

/** « 9,90 USDC/mois », « Gratuit », « 0,02 USDC/requête »… */
export function planPrice(p: PlanPriceLike, t: Dictionary, locale: Locale): string {
  if (p.kind === "FREE") return t.market.free;
  const amount = money(p.priceAmount, p.currency, locale);
  if (p.kind === "SUBSCRIPTION") return `${amount}${p.interval === "YEAR" ? t.market.perYear : t.market.perMonth}`;
  if (p.kind === "USAGE") return `${amount}${format(t.market.perUnit, { unit: p.unitName ?? "" })}`;
  return amount;
}

export function dateFmt(d: Date | string, locale: Locale, style: "short" | "medium" | "long" = "medium") {
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: style }).format(new Date(d));
}

export function dateTimeFmt(d: Date | string, locale: Locale) {
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "short", timeStyle: "short" }).format(new Date(d));
}

export const ratingOf = (p: { ratingSum: number; ratingCount: number }) => (p.ratingCount ? p.ratingSum / p.ratingCount : null);

export function compact(n: number, locale: Locale) {
  return new Intl.NumberFormat(intlLocale(locale), { notation: n >= 10_000 ? "compact" : "standard" }).format(n);
}
