import { applyDiscount } from "./money";

/** Types alignés sur Prisma, sans dépendre du client (utilisable côté navigateur). */
export type PlanKindName = "SUBSCRIPTION" | "ONE_TIME" | "USAGE" | "FREE";
export type IntervalName = "MONTH" | "YEAR";

export interface PlanLike {
  kind: PlanKindName;
  priceAmount: bigint;
  currency: string;
  minQuantity: number;
  interval?: IntervalName | null;
}

export interface DiscountLike {
  percentBps: number | null;
  amountOff: bigint | null;
  currency: string | null;
}

export class PricingError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

/** Calcule le prix d'une commande. Pur et déterministe : utilisé à l'affichage ET à l'encaissement. */
export function priceOrder(plan: PlanLike, quantity: number, discount?: DiscountLike | null) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000) throw new PricingError("invalid_quantity");
  if (plan.kind === "USAGE" && quantity < plan.minQuantity) throw new PricingError("quantity_below_minimum");
  if (plan.kind !== "USAGE" && quantity !== 1) throw new PricingError("invalid_quantity");
  if (plan.kind === "FREE") return { subtotal: 0n, discount: 0n, total: 0n };

  const subtotal = plan.priceAmount * BigInt(quantity);
  let off = 0n;
  if (discount) {
    if (discount.amountOff != null && discount.currency !== plan.currency) throw new PricingError("discount_currency_mismatch");
    off = applyDiscount(subtotal, discount);
  }
  return { subtotal, discount: off, total: subtotal - off };
}

/** Date de fin d'une période d'abonnement (gère les fins de mois : 31 janv. + 1 mois = 28/29 févr.). */
export function addInterval(from: Date, interval: IntervalName, count = 1): Date {
  const d = new Date(from);
  const day = d.getUTCDate();
  if (interval === "MONTH") d.setUTCMonth(d.getUTCMonth() + count, 1);
  else d.setUTCFullYear(d.getUTCFullYear() + count, d.getUTCMonth(), 1);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

export const addDays = (from: Date, days: number) => new Date(from.getTime() + days * 86_400_000);

/** Devises acceptées : uniquement des crypto-actifs payés sur Solana. */
export const CRYPTO = ["USDC", "SOL"] as const;
export const isCrypto = (c: string) => (CRYPTO as readonly string[]).includes(c);
