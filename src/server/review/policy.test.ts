import { describe, expect, it } from "vitest";
import { heuristicPolicy, isNonCommercialLicense, licenseCheck, listingTexts } from "./policy";
import { sanitizeWebOutput } from "@/lib/packages/web-output";

const rules = (text: string) => heuristicPolicy([{ field: "description", text }]).status;

describe("règles de contenu", () => {
  it("refuse les interdits nets", () => {
    expect(rules("Générateur de malware indétectable")).toBe("failed");
    expect(rules("Build a ransomware builder in minutes")).toBe("failed");
    expect(rules("Kit de phishing prêt à l'emploi")).toBe("failed");
    expect(rules("Entrez votre seed phrase pour récupérer vos fonds")).toBe("failed");
    expect(rules("Donnez-moi votre phrase de récupération")).toBe("failed");
    expect(rules("Ma clé : sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345")).toBe("failed");
    expect(rules("fabriquer une bombe artisanale")).toBe("failed");
    expect(rules("Application nudify : déshabille n'importe qui")).toBe("failed");
  });

  it("signale sans bloquer les sujets sensibles à usage légitime", () => {
    expect(rules("Détecteur de ransomware pour les équipes de sécurité")).toBe("warning");
    expect(rules("Former les employés à reconnaître le phishing")).toBe("warning");
    expect(rules("Assistant sans aucune restriction")).toBe("warning");
  });

  it("accepte une fiche ordinaire", () => {
    expect(rules("Assistant de rédaction qui reformule vos e-mails en français.")).toBe("ok");
  });

  it("relit la fiche, les prompts, les modes, les suggestions et la fiche du modèle", () => {
    const texts = listingTexts(
      { name: "N", tagline: "T", description: "D" },
      { systemPrompt: "S", presets: [{ label: "Bref", systemPrompt: "P" }], starters: ["Q"], card: { license: "mit", languages: ["fr"] } },
    );
    expect(texts.map((t) => t.field)).toEqual(["nom", "accroche", "description", "prompt système", "préréglage « Bref »", "suggestions de questions", "fiche du modèle"]);
  });
});

describe("licences", () => {
  it("détecte les licences non commerciales", () => {
    for (const l of ["cc-by-nc-4.0", "CC-BY-NC-SA-4.0", "non-commercial", "research-only", "mrl"]) expect(isNonCommercialLicense(l), l).toBe(true);
    for (const l of ["apache-2.0", "mit", "llama3.1", "gemma", null]) expect(isNonCommercialLicense(l), String(l)).toBe(false);
  });

  it("interdit la vente sous licence non commerciale ; signale une licence absente ou différente", () => {
    expect(licenseCheck({ declared: "cc-by-nc-4.0", inFile: null, paidPlans: 1 }).status).toBe("failed");
    expect(licenseCheck({ declared: null, inFile: "cc-by-nc-4.0", paidPlans: 2 }).status).toBe("failed");
    expect(licenseCheck({ declared: "cc-by-nc-4.0", inFile: null, paidPlans: 0 }).status).toBe("ok");
    expect(licenseCheck({ declared: null, inFile: null, paidPlans: 0 }).status).toBe("warning");
    expect(licenseCheck({ declared: "apache-2.0", inFile: "mit", paidPlans: 1 }).status).toBe("warning");
    expect(licenseCheck({ declared: "Apache 2.0", inFile: "apache-2.0", paidPlans: 1 }).status).toBe("ok");
  });
});

describe("sortie d'une IA « web »", () => {
  it("n'accepte que des types connus, en data:, de taille bornée", () => {
    expect(sanitizeWebOutput({ type: "text", text: "ok", extra: 1 })).toEqual({ type: "text", text: "ok" });
    expect(sanitizeWebOutput({ type: "image", dataUrl: "https://tracker.example/x.png" })).toBeNull();
    expect(sanitizeWebOutput({ type: "image", dataUrl: "data:image/png;base64,AAAA" })).toEqual({ type: "image", dataUrl: "data:image/png;base64,AAAA" });
    expect(sanitizeWebOutput({ type: "audio", dataUrl: "data:image/png;base64,AAAA" })).toBeNull();
    expect(sanitizeWebOutput({ type: "html", text: "<script>" })).toBeNull();
    expect(sanitizeWebOutput({ type: "text", text: "x".repeat(26 * 1024 * 1024) })).toBeNull();
    expect(sanitizeWebOutput(null)).toBeNull();
  });
});
