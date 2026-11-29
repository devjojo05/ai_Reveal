import { describe, expect, it } from "vitest";
import { addInterval, priceOrder, PricingError } from "./pricing";

const sub = { kind: "SUBSCRIPTION" as const, priceAmount: 1999n, currency: "EUR", minQuantity: 1, interval: "MONTH" as const };
const usage = { kind: "USAGE" as const, priceAmount: 5n, currency: "EUR", minQuantity: 100 };

describe("priceOrder", () => {
  it("abonnement et réduction en pourcentage", () => {
    expect(priceOrder(sub, 1)).toEqual({ subtotal: 1999n, discount: 0n, total: 1999n });
    expect(priceOrder(sub, 1, { percentBps: 2000, amountOff: null, currency: null })).toEqual({ subtotal: 1999n, discount: 399n, total: 1600n });
  });
  it("réduction fixe plafonnée au montant", () => {
    expect(priceOrder(sub, 1, { percentBps: null, amountOff: 5000n, currency: "EUR" }).total).toBe(0n);
    expect(() => priceOrder(sub, 1, { percentBps: null, amountOff: 100n, currency: "USD" })).toThrow(PricingError);
  });
  it("paiement à l'usage : quantité minimale", () => {
    expect(priceOrder(usage, 250).total).toBe(1250n);
    expect(() => priceOrder(usage, 99)).toThrow("quantity_below_minimum");
  });
  it("refuse une quantité ≠ 1 hors usage, et les quantités absurdes", () => {
    expect(() => priceOrder(sub, 2)).toThrow("invalid_quantity");
    expect(() => priceOrder(usage, 0)).toThrow("invalid_quantity");
    expect(() => priceOrder(usage, 1.5)).toThrow("invalid_quantity");
  });
  it("gratuit = 0", () => {
    expect(priceOrder({ ...sub, kind: "FREE" }, 1).total).toBe(0n);
  });
});

describe("addInterval", () => {
  it("gère les fins de mois et années bissextiles", () => {
    expect(addInterval(new Date("2026-01-31T10:00:00Z"), "MONTH").toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(addInterval(new Date("2028-01-31T00:00:00Z"), "MONTH").toISOString()).toBe("2028-02-29T00:00:00.000Z");
    expect(addInterval(new Date("2028-02-29T00:00:00Z"), "YEAR").toISOString()).toBe("2029-02-28T00:00:00.000Z");
    expect(addInterval(new Date("2026-03-15T00:00:00Z"), "MONTH").toISOString()).toBe("2026-04-15T00:00:00.000Z");
  });
});
