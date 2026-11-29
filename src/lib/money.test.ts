import { describe, expect, it } from "vitest";
import { applyBps, computeSplit, formatAmount, formatBps, parseAmount } from "./money";

describe("applyBps", () => {
  it("calcule 10 % sans flottant, arrondi inférieur", () => {
    expect(applyBps(1999n, 1000)).toBe(199n);
    expect(applyBps(10_000n, 1000)).toBe(1000n);
  });
  it("refuse les taux invalides", () => {
    expect(() => applyBps(100n, -1)).toThrow(RangeError);
    expect(() => applyBps(100n, 10_001)).toThrow(RangeError);
    expect(() => applyBps(100n, 12.5)).toThrow(RangeError);
  });
});

describe("computeSplit", () => {
  it("répartit un paiement et conserve la somme exacte", () => {
    const s = computeSplit({ gross: 4999n, commissionBps: 1000, paymentFee: 175n, networkFee: 0n, infraCost: 50n });
    expect(s.platformCommission).toBe(499n);
    expect(s.creatorNet).toBe(4999n - 499n - 175n - 50n);
    expect(s.paymentFee + s.networkFee + s.infraCost + s.platformNet + s.affiliateCommission + s.creatorNet).toBe(s.gross);
  });

  it("prélève l'affiliation sur la part plateforme, pas sur le créateur", () => {
    const withAff = computeSplit({ gross: 10_000n, commissionBps: 1000, affiliateBps: 300 });
    const without = computeSplit({ gross: 10_000n, commissionBps: 1000 });
    expect(withAff.creatorNet).toBe(without.creatorNet);
    expect(withAff.affiliateCommission).toBe(300n);
    expect(withAff.platformNet).toBe(700n);
  });

  it("refuse une affiliation supérieure à la commission", () => {
    expect(() => computeSplit({ gross: 100n, commissionBps: 500, affiliateBps: 600 })).toThrow(RangeError);
  });

  it("refuse une vente dont les frais dépassent le montant", () => {
    expect(() => computeSplit({ gross: 100n, commissionBps: 1000, paymentFee: 95n })).toThrow(RangeError);
  });

  it("conserve l'invariant sur de nombreux montants", () => {
    for (let g = 0n; g < 5000n; g += 37n) {
      for (const bps of [0, 1, 999, 1000, 2500, 5000]) {
        const s = computeSplit({ gross: g, commissionBps: bps });
        expect(s.platformNet + s.creatorNet).toBe(g);
        expect(s.creatorNet).toBeGreaterThanOrEqual(0n);
      }
    }
  });
});

describe("parseAmount / formatAmount", () => {
  it("convertit les saisies décimales", () => {
    expect(parseAmount("12.5", "EUR")).toBe(1250n);
    expect(parseAmount("12,50", "EUR")).toBe(1250n);
    expect(parseAmount("0.000001", "USDC")).toBe(1n);
    expect(parseAmount("1", "SOL")).toBe(1_000_000_000n);
    expect(parseAmount("500", "JPY")).toBe(500n);
  });
  it("refuse les saisies invalides ou trop précises", () => {
    for (const bad of ["", "abc", "-1", "1.234", "1e3", "1.2.3"]) expect(() => parseAmount(bad, "EUR")).toThrow();
    expect(() => parseAmount("1.5", "JPY")).toThrow();
  });
  it("formate selon la devise", () => {
    expect(formatAmount(123456n, "USD", "en-US")).toBe("1,234.56 $");
    expect(formatAmount(5n, "EUR", "en-US")).toBe("0.05 €");
    expect(formatAmount(9_900_000n, "USDC", "en-US")).toBe("9.90 USDC");
    expect(formatAmount(0n, "USDC", "en-US")).toBe("0.00 USDC");
    expect(formatAmount(5_000n, "SOL", "en-US")).toBe("0.000005 SOL");
    expect(formatAmount(1_234_567n, "USDC", "en-US")).toBe("1.234567 USDC");
    expect(formatBps(1000, "en-US")).toBe("10%");
    expect(formatBps(1250, "en-US")).toBe("12.5%");
  });
});
