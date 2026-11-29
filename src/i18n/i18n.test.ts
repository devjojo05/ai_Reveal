import { describe, expect, it } from "vitest";
import { en } from "./en";
import { fr } from "./fr";
import { format, negotiateLocale } from "./index";

function shape(o: unknown, prefix = ""): string[] {
  if (Array.isArray(o)) return [`${prefix}[${o.length}]`, ...o.flatMap((v, i) => shape(v, `${prefix}[${i}]`))];
  if (o && typeof o === "object") return Object.entries(o).flatMap(([k, v]) => shape(v, prefix ? `${prefix}.${k}` : k));
  return [prefix];
}

describe("i18n", () => {
  it("l'anglais et le français ont exactement les mêmes clés", () => {
    expect(shape(en).sort()).toEqual(shape(fr).sort());
  });
  it("aucune traduction vide", () => {
    const empty = (o: unknown): boolean =>
      typeof o === "string" ? o.trim() === "" : o && typeof o === "object" ? Object.values(o).some(empty) : false;
    expect(empty(fr)).toBe(false);
    expect(empty(en)).toBe(false);
  });
  it("négocie la langue", () => {
    expect(negotiateLocale("en-US,en;q=0.9")).toBe("en");
    expect(negotiateLocale("de-DE,en;q=0.5,fr;q=0.8")).toBe("fr");
    expect(negotiateLocale("de")).toBe("fr");
    expect(negotiateLocale(null)).toBe("fr");
  });
  it("remplace les variables", () => {
    expect(format("Bonjour {name}", { name: "Ada" })).toBe("Bonjour Ada");
    expect(format("{x}")).toBe("{x}");
  });
});
