import { describe, expect, it } from "vitest";
import { PRODUCT_TYPES as SERVER_TYPES } from "@/server/catalog/catalog";
import { parseEnv } from "./env-file";
import { ManifestError, parseManifest, PRODUCT_TYPES, toDecimal, toMinor } from "./manifest";

const base = {
  name: "Mon assistant",
  tagline: "Une IA qui aide vraiment",
  description: "file:README.md",
  type: "ASSISTANT",
  connector: { kind: "OPENAI_COMPATIBLE", baseUrl: "http://localhost:11434/v1", model: "llama3.2" },
  version: "1.0.0",
  plans: [{ name: "Gratuit", kind: "FREE", requestQuota: 20 }],
};

const issues = (raw: unknown) => {
  try {
    parseManifest(raw);
    return [];
  } catch (e) {
    return (e as ManifestError).issues;
  }
};

describe("manifeste aimarket.json", () => {
  it("accepte un manifeste minimal et applique les valeurs par défaut", () => {
    const m = parseManifest(base);
    expect(m.demo).toBe(true);
    expect(m.plans[0]!.currency).toBe("USDC");
    expect(m.media).toEqual([]);
  });

  it("refuse les devises non crypto, l'usage illimité et les champs inconnus", () => {
    expect(issues({ ...base, plans: [{ name: "Pro", kind: "SUBSCRIPTION", currency: "EUR", price: "9", interval: "MONTH", requestQuota: 10 }] }).join()).toContain("USDC ou SOL");
    expect(issues({ ...base, plans: [{ name: "Pro", kind: "SUBSCRIPTION", price: "9", interval: "MONTH" }] }).join()).toContain("quota obligatoire");
    expect(issues({ ...base, apiKey: "sk-secret" }).join()).toMatch(/apiKey|Unrecognized|non reconnu/i);
  });

  it("exige l'URL du connecteur, la variable du secret Anthropic, un intervalle d'abonnement", () => {
    expect(issues({ ...base, connector: { kind: "OPENAI_COMPATIBLE" } }).join()).toContain("connector.baseUrl");
    expect(issues({ ...base, connector: { kind: "ANTHROPIC" } }).join()).toContain("connector.secretEnv");
    expect(issues({ ...base, plans: [{ name: "Pro", kind: "SUBSCRIPTION", price: "9", requestQuota: 10 }] }).join()).toContain("plans.0.interval");
  });

  it("refuse deux offres du même nom", () => {
    expect(issues({ ...base, plans: [base.plans[0], { ...base.plans[0] }] }).join()).toContain("double");
  });

  it("garde la même liste de types que le serveur", () => {
    expect([...PRODUCT_TYPES]).toEqual([...SERVER_TYPES]);
  });
});

describe("montants", () => {
  it("convertit sans flottant dans les deux sens", () => {
    expect(toMinor("9.90", "USDC")).toBe("9900000");
    expect(toMinor("0.05", "SOL")).toBe("50000000");
    expect(toDecimal("9900000", "USDC")).toBe("9.9");
    expect(toDecimal(50_000_000n, "SOL")).toBe("0.05");
    expect(toDecimal("0", "USDC")).toBe("0");
    expect(() => toMinor("1.1234567", "USDC")).toThrow(ManifestError);
  });
});

describe("fichier .env", () => {
  it("lit les valeurs, guillemets et commentaires", () => {
    expect(parseEnv(`# commentaire\nOPENAI_API_KEY=sk-123 # fin\nexport A="b c"\nB='d'\n\nINVALID LINE`)).toEqual({ OPENAI_API_KEY: "sk-123", A: "b c", B: "d" });
  });
});

describe("manifeste d'une IA locale", () => {
  const local = { ...base, connector: undefined, type: "LLM", local: { runtime: "llama.cpp", model: "./model.gguf" }, plans: [{ name: "Licence", kind: "ONE_TIME", price: "4.90" }] };

  it("accepte un modèle .gguf sans quota, avec hébergement par la plateforme par défaut", () => {
    const m = parseManifest(local);
    expect(m.local?.hosting).toBe("platform");
    expect(m.plans[0]!.requestQuota).toBeUndefined();
  });

  it("exige soit un connecteur, soit une IA locale, et refuse le paiement à l'usage en local", () => {
    expect(issues({ ...local, connector: base.connector }).join()).toContain("soit « connector »");
    expect(issues({ ...local, local: undefined }).join()).toContain("soit « connector »");
    expect(issues({ ...local, plans: [{ name: "U", kind: "USAGE", price: "0.01" }] }).join()).toContain("paiement à l'usage impossible");
    expect(issues({ ...local, local: { runtime: "llama.cpp", model: "./model.bin" } }).join()).toContain(".gguf");
    expect(issues({ ...local, local: { runtime: "web", files: [{ path: "model.onnx", src: "./m.onnx" }] } }).join()).toContain("index.js");
    expect(issues({ ...local, local: { runtime: "llama.cpp", model: "./m.gguf", config: { entry: "x.js" } } }).join()).toContain("réservé aux IA « web »");
    expect(issues({ ...local, local: { runtime: "web", files: [{ path: "../x.js", src: "x.js" }] } }).join()).toContain("nom de fichier");
  });
});

describe("options des développeurs (IA locale)", () => {
  const local = { ...base, connector: undefined, type: "LLM", plans: [{ name: "Gratuit", kind: "FREE" }] };

  it("variantes, génération, modes, suggestions, schéma JSON et fiche du modèle", () => {
    const m = parseManifest({
      ...local,
      local: {
        runtime: "llama.cpp",
        variants: [{ src: "./q4.gguf", label: "Léger" }, { src: "./q8.gguf", label: "Précis" }],
        card: { license: "apache-2.0", languages: ["fr"] },
        config: {
          temperature: 0.6, topP: 0.9, topK: 40, minP: 0.05, repeatPenalty: 1.1, seed: 3, stop: ["###"], userAdjustable: ["temperature", "systemPrompt"],
          presets: [{ id: "bref", label: "Bref", systemPrompt: "Réponds brièvement." }], starters: ["Bonjour"], jsonSchema: { type: "object", properties: {} },
        },
      },
    });
    expect(m.local?.variants).toHaveLength(2);
    expect(m.local?.card?.license).toBe("apache-2.0");
  });

  it("refuse les options incohérentes", () => {
    expect(issues({ ...local, local: { runtime: "llama.cpp", model: "./a.gguf", variants: [{ src: "./b.gguf", label: "B" }] } }).join()).toContain("soit « model », soit « variants »");
    expect(issues({ ...local, local: { runtime: "llama.cpp", variants: [{ src: "./a.gguf", label: "X" }, { src: "./b.gguf", label: "x" }] } }).join()).toContain("même nom");
    expect(issues({ ...local, local: { runtime: "llama.cpp", variants: [{ src: "./a.bin", label: "A" }] } }).join()).toContain(".gguf");
    expect(issues({ ...local, local: { runtime: "llama.cpp", model: "./a.gguf", config: { userAdjustable: ["tout"] } } }).length).toBeGreaterThan(0);
    expect(issues({ ...local, local: { runtime: "llama.cpp", model: "./a.gguf", config: { presets: [{ id: "a", label: "A", systemPrompt: "x" }, { id: "a", label: "B", systemPrompt: "y" }] } } }).join()).toContain("en double");
    expect(issues({ ...local, local: { runtime: "web", files: [{ path: "index.js", src: "./index.js" }], config: { presets: [] } } }).join()).toContain("réservé à llama.cpp");
  });

  it("comparaison de configuration indépendante de l'ordre des clés", async () => {
    const { canonical } = await import("./local");
    expect(canonical({ a: 1, card: { license: "mit", languages: ["fr"] } })).toBe(canonical({ card: { languages: ["fr"], license: "mit" }, a: 1, b: undefined }));
    expect(canonical({ a: [1, 2] })).not.toBe(canonical({ a: [2, 1] }));
  });

  it("liste des réglages modifiables identique au serveur", async () => {
    const { ADJUSTABLE: SERVER } = await import("@/server/packages/packages");
    const { ADJUSTABLE } = await import("./manifest");
    expect([...ADJUSTABLE]).toEqual([...SERVER]);
  });
});

describe("messages précis et lecture des fichiers", () => {
  const local = { ...base, connector: undefined, type: "LLM", plans: [{ name: "Gratuit", kind: "FREE" }], local: { runtime: "llama.cpp", model: "./m.gguf" } };

  it("champ mal orthographié : propose le bon nom ; champ invalide : explication et exemple", () => {
    const misspelled = issues({ ...local, local: { ...local.local, config: { temprature: 0.5 } }, plans: [{ name: "Gratuit", kind: "FREE", prix: "1" }] }).join("\n");
    expect(misspelled).toContain("vouliez-vous dire « temperature »");
    expect(misspelled).toContain("vouliez-vous dire « price »");
    const short = issues({ ...local, tagline: "ok" }).join("\n");
    expect(short).toContain("tagline : trop court");
    expect(short).toContain("Exemple :");
  });

  it("JSON invalide : ligne, colonne et cause probable", async () => {
    const { mkdtemp, writeFile } = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    const { loadManifest } = await import("./manifest");
    const dir = await mkdtemp(path.join(os.tmpdir(), "aim-json-"));
    await writeFile(path.join(dir, "aimarket.json"), '{\n  "$schema": "http://x/s.json",\n  "name": "A",,\n  "type": "LLM"\n}');
    const e = (await loadManifest(dir).catch((x: unknown) => x)) as ManifestError;
    expect(e.issues[0]).toMatch(/ligne 3/);
    expect(e.issues[0]).toContain("virgule en trop");
  });

  it("lit l'en-tête d'un vrai fichier GGUF : nom, contexte, licence", async () => {
    const { mkdtemp, writeFile } = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    const { buildTinyModel } = await import("../../tests/fixtures/tiny-model.mjs");
    const { inspectGguf } = await import("./inspect");
    const dir = await mkdtemp(path.join(os.tmpdir(), "aim-gguf-"));
    await writeFile(path.join(dir, "m.gguf"), buildTinyModel({ name: "Tiny-Test", license: "apache-2.0" }));
    await writeFile(path.join(dir, "faux.gguf"), "<html>pas un modèle</html>");
    const s = await inspectGguf(path.join(dir, "m.gguf"));
    expect(s).toMatchObject({ name: "Tiny-Test", license: "apache-2.0", contextLength: 512, architecture: "llama" });
    await expect(inspectGguf(path.join(dir, "faux.gguf"))).rejects.toThrow("pas un fichier GGUF");
  });
});
