/**
 * Montants monétaires. Règle absolue : jamais de nombres à virgule flottante.
 * Tout est en entiers d'unités mineures (BigInt) : centimes, micro-USDC, lamports.
 */
export const CURRENCIES = {
  EUR: { decimals: 2, symbol: "€" },
  USD: { decimals: 2, symbol: "$" },
  GBP: { decimals: 2, symbol: "£" },
  JPY: { decimals: 0, symbol: "¥" },
  USDC: { decimals: 6, symbol: "USDC" },
  SOL: { decimals: 9, symbol: "SOL" },
} as const;

export type Currency = keyof typeof CURRENCIES;

export function isCurrency(v: string): v is Currency {
  return Object.hasOwn(CURRENCIES, v);
}

/** 1 % = 100 points de base. 10 % = 1000 bps. */
export const MAX_BPS = 10_000;

export function assertBps(bps: number): void {
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_BPS) {
    throw new RangeError(`Taux invalide : ${bps} bps (entier entre 0 et ${MAX_BPS} attendu).`);
  }
}

/** Part en bps d'un montant, arrondie à l'unité inférieure (jamais en faveur de la plateforme). */
export function applyBps(amount: bigint, bps: number): bigint {
  assertBps(bps);
  if (amount < 0n) throw new RangeError("Montant négatif.");
  return (amount * BigInt(bps)) / BigInt(MAX_BPS);
}

export interface SplitInput {
  /** Montant payé par le client. */
  gross: bigint;
  /** Commission plateforme en bps (configurable dans l'administration). */
  commissionBps: number;
  /** Frais de paiement réellement facturés (aucun pour Solana : les frais réseau sont payés par l'acheteur). */
  paymentFee?: bigint;
  /** Frais réseau blockchain réellement payés. */
  networkFee?: bigint;
  /** Coût d'infrastructure IA imputé au créateur. */
  infraCost?: bigint;
  /** Commission d'affiliation en bps du montant brut, prélevée sur la part plateforme. */
  affiliateBps?: number;
  /** Programme d'affiliation du créateur : bps du montant brut, prélevés sur la part créateur. */
  creatorAffiliateBps?: number;
}

export interface Split {
  gross: bigint;
  paymentFee: bigint;
  networkFee: bigint;
  infraCost: bigint;
  platformCommission: bigint;
  affiliateCommission: bigint;
  creatorAffiliateCommission: bigint;
  platformNet: bigint;
  creatorNet: bigint;
}

/**
 * Répartition transparente d'un paiement. Invariant vérifié :
 * gross = paymentFee + networkFee + infraCost + platformNet + affiliateCommission
 *         + creatorAffiliateCommission + creatorNet
 */
export function computeSplit(input: SplitInput): Split {
  const paymentFee = input.paymentFee ?? 0n;
  const networkFee = input.networkFee ?? 0n;
  const infraCost = input.infraCost ?? 0n;
  const { gross } = input;
  if (gross < 0n || paymentFee < 0n || networkFee < 0n || infraCost < 0n) throw new RangeError("Montant négatif.");

  const platformCommission = applyBps(gross, input.commissionBps);
  const affiliateCommission = applyBps(gross, input.affiliateBps ?? 0);
  if (affiliateCommission > platformCommission) {
    throw new RangeError("La commission d'affiliation ne peut pas dépasser la commission plateforme.");
  }
  const creatorAffiliateCommission = applyBps(gross, input.creatorAffiliateBps ?? 0);
  const creatorNet = gross - platformCommission - paymentFee - networkFee - infraCost - creatorAffiliateCommission;
  if (creatorNet < 0n) throw new RangeError("Les frais dépassent le montant payé : vente refusée.");

  const split: Split = {
    gross,
    paymentFee,
    networkFee,
    infraCost,
    platformCommission,
    affiliateCommission,
    creatorAffiliateCommission,
    platformNet: platformCommission - affiliateCommission,
    creatorNet,
  };
  const total =
    split.paymentFee + split.networkFee + split.infraCost + split.platformNet +
    split.affiliateCommission + split.creatorAffiliateCommission + split.creatorNet;
  if (total !== gross) throw new Error("Incohérence de répartition (bug) : la somme ne correspond pas au montant brut.");
  return split;
}

/** Convertit une saisie décimale (« 12.5 ») en unités mineures sans flottant. */
export function parseAmount(input: string, currency: Currency): bigint {
  const decimals = CURRENCIES[currency].decimals;
  const s = input.trim().replace(",", ".");
  const re = decimals > 0 ? new RegExp(String.raw`^\d+(\.\d{1,${decimals}})?$`) : /^\d+$/;
  if (!re.test(s)) throw new RangeError(`Montant invalide : « ${input} »`);
  const [whole = "0", frac = ""] = s.split(".");
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

export function formatAmount(amount: bigint, currency: Currency, locale = "fr-FR"): string {
  const { decimals, symbol } = CURRENCIES[currency];
  const neg = amount < 0n;
  const abs = neg ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = abs % base;
  const wholeStr = new Intl.NumberFormat(locale).format(whole);
  const sep = new Intl.NumberFormat(locale).format(1.5).charAt(1);
  // Au moins 2 décimales, jusqu'à la précision de la devise sans zéros inutiles : 9,90 USDC ; 0,000005 SOL.
  const fracStr = frac.toString().padStart(decimals, "0").replace(/0+$/, "").padEnd(Math.min(2, decimals), "0");
  const body = fracStr ? `${wholeStr}${sep}${fracStr}` : wholeStr;
  return `${neg ? "-" : ""}${body} ${symbol}`;
}

export function formatBps(bps: number, locale = "fr-FR"): string {
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(bps / MAX_BPS);
}

/** Applique une réduction (pourcentage en bps ou montant fixe) sans jamais passer sous zéro. */
export function applyDiscount(subtotal: bigint, d: { percentBps?: number | null; amountOff?: bigint | null }): bigint {
  if (d.percentBps != null) return applyBps(subtotal, d.percentBps);
  if (d.amountOff != null) return d.amountOff > subtotal ? subtotal : d.amountOff;
  return 0n;
}

/** Conversion d'unités mineures en nombre (affichage et graphiques uniquement, jamais pour calculer). */
export function toDisplayNumber(amount: bigint, currency: Currency): number {
  return Number(amount) / 10 ** CURRENCIES[currency].decimals;
}
