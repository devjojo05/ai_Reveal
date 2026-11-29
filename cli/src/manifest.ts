import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { FIELDS, fieldDoc } from "./fields";

/**
 * Manifeste d'une IA : aimarket.json, à la racine du projet du développeur.
 * Les textes longs peuvent venir de fichiers : "file:README.md".
 * Les secrets ne sont JAMAIS dans le manifeste : seulement le nom de la variable
 * d'environnement qui les contient (connector.secretEnv).
 */

/** Doit rester identique à PRODUCT_TYPES côté serveur (vérifié par un test). */
export const PRODUCT_TYPES = [
  "AGENT", "CHATBOT", "LLM", "IMAGE", "VIDEO", "AUDIO", "VOICE", "CODE",
  "PRODUCTIVITY", "AUTOMATION", "API", "CUSTOM_MODEL", "ASSISTANT", "WORKFLOW",
] as const;

export const CONNECTOR_KINDS = ["OPENAI_COMPATIBLE", "ANTHROPIC", "HTTP_WEBHOOK", "PLATFORM_PROVIDER"] as const;

const decimal = z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(",", "."))
  .refine((v) => /^\d+(\.\d+)?$/.test(v), "prix invalide (ex. \"9.90\")");

export const planSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    description: z.string().max(500).optional(),
    kind: z.enum(["FREE", "SUBSCRIPTION", "ONE_TIME", "USAGE"]),
    currency: z.enum(["USDC", "SOL"], { message: "devise : USDC ou SOL uniquement (paiements en crypto)" }).default("USDC"),
    price: decimal.default("0"),
    interval: z.enum(["MONTH", "YEAR"]).optional(),
    trialDays: z.number().int().min(0).max(90).default(0),
    requestQuota: z.number().int().min(1).max(10_000_000).optional(),
    includedUnits: z.number().int().min(0).max(10_000_000).default(0),
    unitName: z.string().trim().min(1).max(30).default("requête"),
    minQuantity: z.number().int().min(1).max(100_000).default(1),
    licenseDays: z.number().int().min(1).max(3650).optional(),
    seats: z.number().int().min(1).max(1000).default(1),
    features: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
    apiAccess: z.boolean().default(false),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.kind === "SUBSCRIPTION" && !p.interval) ctx.addIssue({ code: "custom", path: ["interval"], message: "obligatoire pour un abonnement (MONTH ou YEAR)" });
    if (p.kind !== "SUBSCRIPTION" && p.trialDays > 0) ctx.addIssue({ code: "custom", path: ["trialDays"], message: "essai gratuit réservé aux abonnements" });
    if (p.kind === "FREE" && (p.requestQuota ?? 0) > 1000) ctx.addIssue({ code: "custom", path: ["requestQuota"], message: "1000 requêtes maximum pour une offre gratuite" });
    if (p.kind === "FREE" && Number(p.price) !== 0) ctx.addIssue({ code: "custom", path: ["price"], message: "une offre gratuite coûte 0" });
    if (p.kind !== "FREE" && Number(p.price) <= 0) ctx.addIssue({ code: "custom", path: ["price"], message: "prix obligatoire" });
  });

const mediaItem = z.union([
  z.string().min(1),
  z.object({ src: z.string().min(1), alt: z.string().max(200).optional(), kind: z.enum(["IMAGE", "VIDEO"]).optional() }).strict(),
]);

const packagePath = z
  .string()
  .regex(/^[A-Za-z0-9._-]{1,120}(\/[A-Za-z0-9._-]{1,120}){0,4}$/, "nom de fichier : lettres, chiffres, . _ - et / uniquement")
  .refine((p) => !p.split("/").some((x) => x === "." || x === ".."), "nom de fichier invalide");

export const localFileSchema = z
  .object({
    /** Nom dans le paquet (ce que voit le moteur ou le code de l'IA). */
    path: packagePath,
    /** Fichier sur votre ordinateur. */
    src: z.string().min(1),
    role: z.enum(["MODEL", "CODE", "ASSET"]).optional(),
    /** Hébergement chez vous : adresse https où vous publierez le fichier chiffré (.aimenc). */
    url: z.string().url().optional(),
  })
  .strict();

/** Doit rester identique à ADJUSTABLE côté serveur : réglages que l'acheteur peut modifier dans l'app. */
export const ADJUSTABLE = ["temperature", "topP", "topK", "minP", "repeatPenalty", "maxTokens", "seed", "systemPrompt"] as const;

/** Réglages réservés aux modèles llama.cpp. */
const LLAMA_ONLY = ["contextSize", "temperature", "maxTokens", "systemPrompt", "topP", "topK", "minP", "repeatPenalty", "seed", "stop", "userAdjustable", "presets", "jsonSchema"] as const;

export const cardSchema = z
  .object({
    /** Licence du modèle (ex. apache-2.0, mit, llama3.1, cc-by-nc-4.0) : une licence non commerciale interdit les offres payantes. */
    license: z.string().trim().min(1).max(80),
    licenseUrl: z.string().url().optional(),
    baseModel: z.string().trim().max(120).optional(),
    languages: z.array(z.string().trim().min(2).max(20)).max(30).optional(),
    intendedUse: z.string().max(2000).optional(),
    limitations: z.string().max(2000).optional(),
    trainingData: z.string().max(2000).optional(),
  })
  .strict();

const presetSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{1,32}$/, "identifiant : a-z, 0-9 et - (32 caractères au plus)"),
    label: z.string().trim().min(1).max(60),
    /** Texte ou "file:chemin". */
    systemPrompt: z.string().min(1),
    temperature: z.number().min(0).max(2).optional(),
  })
  .strict();

export const localSchema = z
  .object({
    runtime: z.enum(["llama.cpp", "web"]),
    /** Raccourci llama.cpp : chemin du fichier .gguf. */
    model: z.string().min(1).optional(),
    /** Plusieurs quantifications du même modèle : l'app de l'acheteur télécharge celle qui convient à son PC. */
    variants: z
      .array(z.object({ src: z.string().min(1), label: z.string().trim().min(1).max(60), path: packagePath.optional(), description: z.string().max(200).optional(), url: z.string().url().optional() }).strict())
      .min(1)
      .max(8)
      .optional(),
    files: z.array(localFileSchema).max(50).optional(),
    /** "platform" (par défaut) ou { "baseUrl": "https://…" } : chaque fichier chiffré est attendu à baseUrl/<nom>.aimenc. */
    hosting: z.union([z.literal("platform"), z.object({ baseUrl: z.string().url() }).strict()]).default("platform"),
    /** Fiche du modèle, affichée aux acheteurs. */
    card: cardSchema.optional(),
    config: z
      .object({
        contextSize: z.number().int().min(512).max(262_144).optional(),
        systemPrompt: z.string().optional(),
        temperature: z.number().min(0).max(2).optional(),
        topP: z.number().min(0).max(1).optional(),
        topK: z.number().int().min(1).max(1000).optional(),
        minP: z.number().min(0).max(1).optional(),
        repeatPenalty: z.number().min(1).max(2).optional(),
        maxTokens: z.number().int().min(1).max(32_768).optional(),
        seed: z.number().int().min(0).max(2_147_483_647).optional(),
        stop: z.array(z.string().min(1).max(50)).max(8).optional(),
        userAdjustable: z.array(z.enum(ADJUSTABLE)).optional(),
        presets: z.array(presetSchema).max(12).optional(),
        starters: z.array(z.string().trim().min(1).max(200)).max(6).optional(),
        /** Réponses au format JSON imposé : objet du schéma, ou "file:schema.json". */
        jsonSchema: z.union([z.string().startsWith("file:"), z.record(z.string(), z.unknown())]).optional(),
        minRamGb: z.number().min(0).max(1024).optional(),
        minVramGb: z.number().min(0).max(256).optional(),
        entry: z.string().optional(),
        input: z.enum(["text", "messages", "image", "audio"]).optional(),
        output: z.enum(["text", "image", "audio", "json"]).optional(),
        gpu: z.boolean().optional(),
      })
      .strict()
      .default({}),
  })
  .strict()
  .superRefine((l, ctx) => {
    if (l.runtime === "llama.cpp") {
      if (!l.model && !l.variants?.length && !l.files?.some((f) => (f.role ?? "MODEL") === "MODEL")) ctx.addIssue({ code: "custom", path: ["model"], message: "obligatoire : chemin du fichier .gguf (ou « variants »)" });
      if (l.model && l.variants) ctx.addIssue({ code: "custom", path: ["variants"], message: "indiquez soit « model », soit « variants »" });
      if (l.model && !/\.gguf$/i.test(l.model)) ctx.addIssue({ code: "custom", path: ["model"], message: "fichier .gguf attendu" });
      l.variants?.forEach((v, i) => {
        if (!/\.gguf$/i.test(v.path ?? v.src)) ctx.addIssue({ code: "custom", path: ["variants", i, "src"], message: "fichier .gguf attendu" });
      });
      const labels = (l.variants ?? []).map((v) => v.label.toLowerCase());
      if (new Set(labels).size !== labels.length) ctx.addIssue({ code: "custom", path: ["variants"], message: "deux variantes portent le même nom" });
      const ids = (l.config.presets ?? []).map((p) => p.id);
      if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", path: ["config", "presets"], message: "identifiant de préréglage en double" });
      for (const k of ["entry", "input", "output", "gpu"] as const) if (l.config[k] !== undefined) ctx.addIssue({ code: "custom", path: ["config", k], message: "réservé aux IA « web »" });
    } else {
      if (l.model || l.variants) ctx.addIssue({ code: "custom", path: [l.model ? "model" : "variants"], message: "réservé à llama.cpp : utilisez « files »" });
      if (!l.files?.length) ctx.addIssue({ code: "custom", path: ["files"], message: "obligatoire : fichiers de l'IA (code et poids)" });
      const entry = l.config.entry ?? "index.js";
      if (l.files?.length && !l.files.some((f) => f.path === entry)) ctx.addIssue({ code: "custom", path: ["files"], message: `fichier d'entrée « ${entry} » absent de « files »` });
      for (const k of LLAMA_ONLY) if (l.config[k] !== undefined) ctx.addIssue({ code: "custom", path: ["config", k], message: "réservé à llama.cpp" });
    }
  });

export type LocalSpec = z.infer<typeof localSchema>;

export const manifestSchema = z
  .object({
    $schema: z.string().optional(),
    name: z.string().trim().min(2).max(80),
    tagline: z.string().trim().min(5).max(160),
    description: z.string().min(1),
    type: z.enum(PRODUCT_TYPES),
    category: z.string().trim().max(60).optional(),
    logo: z.string().optional(),
    features: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
    tags: z.array(z.string().trim().min(1).max(30)).max(10).default([]),
    documentation: z.string().optional(),
    demo: z.boolean().default(true),
    api: z.boolean().default(false),
    /** Utilisé une seule fois, si le compte n'a pas encore de boutique. */
    store: z.object({ handle: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{2,29}$/, "identifiant : 3 à 30 caractères (a-z, 0-9, -)"), name: z.string().trim().min(2).max(60) }).strict().optional(),
    connector: z
      .object({
        name: z.string().trim().min(2).max(60).optional(),
        kind: z.enum(CONNECTOR_KINDS),
        baseUrl: z.string().url().optional(),
        model: z.string().trim().max(120).optional(),
        provider: z.string().trim().max(40).optional(),
        secretEnv: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "nom de variable d'environnement invalide").optional(),
        timeoutMs: z.number().int().min(1000).max(120_000).optional(),
      })
      .strict()
      .superRefine((c, ctx) => {
        if ((c.kind === "OPENAI_COMPATIBLE" || c.kind === "HTTP_WEBHOOK") && !c.baseUrl) ctx.addIssue({ code: "custom", path: ["baseUrl"], message: "obligatoire pour ce type de connecteur" });
        if (c.kind === "ANTHROPIC" && !c.secretEnv) ctx.addIssue({ code: "custom", path: ["secretEnv"], message: "obligatoire : variable contenant la clé Anthropic" });
        if (c.kind === "PLATFORM_PROVIDER" && !c.provider) ctx.addIssue({ code: "custom", path: ["provider"], message: "obligatoire : identifiant du fournisseur partenaire" });
      })
      .optional(),
    /** IA locale : téléchargée et exécutée sur le PC de l'acheteur (app de bureau). Exclusif de `connector`. */
    local: localSchema.optional(),
    version: z.string().regex(/^\d+\.\d+(\.\d+)?$/, "format : 1.0 ou 1.0.0"),
    changelog: z.string().max(5000).optional(),
    config: z
      .object({
        systemPrompt: z.string().optional(),
        model: z.string().max(120).optional(),
        maxTokens: z.number().int().min(1).max(64_000).optional(),
        temperature: z.number().min(0).max(2).optional(),
      })
      .strict()
      .default({}),
    plans: z.array(planSchema).min(1, "au moins une offre").max(20),
    media: z.array(mediaItem).max(12).default([]),
  })
  .strict()
  .superRefine((m, ctx) => {
    if (!m.connector === !m.local) ctx.addIssue({ code: "custom", path: [m.local ? "local" : "connector"], message: "indiquez soit « connector » (IA exécutée par la plateforme), soit « local » (IA exécutée sur le PC de l'acheteur)" });
    m.plans.forEach((p, i) => {
      if (m.local && p.kind === "USAGE") ctx.addIssue({ code: "custom", path: ["plans", i, "kind"], message: "paiement à l'usage impossible pour une IA locale (FREE, ONE_TIME ou SUBSCRIPTION)" });
      if (!m.local && p.kind !== "USAGE" && p.requestQuota == null && p.includedUnits === 0) ctx.addIssue({ code: "custom", path: ["plans", i, "requestQuota"], message: "quota obligatoire : pas d'usage illimité" });
    });
    const names = m.plans.map((p) => p.name.toLowerCase());
    names.forEach((n, i) => {
      if (names.indexOf(n) !== i) ctx.addIssue({ code: "custom", path: ["plans", i, "name"], message: "nom d'offre en double" });
    });
  });

export type Manifest = z.infer<typeof manifestSchema>;
export type ManifestPlan = z.infer<typeof planSchema>;

export class ManifestError extends Error {
  constructor(public readonly issues: string[]) {
    super(issues.join("\n"));
  }
}

export const MANIFEST_FILE = "aimarket.json";

export async function loadManifest(dir: string, file = MANIFEST_FILE): Promise<Manifest> {
  let text: string;
  try {
    text = await readFile(path.resolve(dir, file), "utf8");
  } catch (e) {
    const missing = (e as NodeJS.ErrnoException).code === "ENOENT";
    throw new ManifestError([missing ? `${file} introuvable dans ${dir}.\n      → Créez-le : aimarket init --local mon-modele.gguf   (ou placez-vous dans le bon dossier, ou --dir DOSSIER)` : `${file} illisible : ${(e as Error).message}`]);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (e) {
    throw new ManifestError([jsonErrorMessage(file, text, e as Error)]);
  }
  return parseManifest(raw);
}

/** Erreur de syntaxe JSON : ligne, colonne, extrait, et la cause la plus probable. */
function jsonErrorMessage(file: string, text: string, e: Error): string {
  const pos = /position (\d+)/.exec(e.message);
  let where = "";
  if (pos) {
    const offset = Number(pos[1]);
    const before = text.slice(0, offset);
    const lineNo = before.split("\n").length;
    const col = offset - before.lastIndexOf("\n");
    const lineText = text.split("\n")[lineNo - 1] ?? "";
    where = ` (ligne ${lineNo}, colonne ${col})\n        ${lineText.trim()}`;
  }
  // Cause la plus probable, d'après la ligne en faute (puis le fichier entier).
  const at = pos ? text.split("\n")[text.slice(0, Number(pos[1])).split("\n").length - 1] ?? "" : "";
  const hint = /,\s*,/.test(at) || /,\s*[}\]]/.test(text)
    ? "virgule en trop (deux virgules de suite, ou une virgule juste avant } ou ])"
    : /'[^']*'\s*:/.test(text)
      ? "les textes et les noms de champs s'écrivent entre guillemets doubles \" \", pas ' '"
      : /^\s*(\/\/|\/\*)/m.test(text)
        ? "les commentaires // ou /* */ ne sont pas permis en JSON"
        : /"\s*\n\s*"/.test(text)
          ? "virgule manquante entre deux champs"
          : "vérifiez les guillemets, les virgules entre les champs et les accolades";
  return `${file} n'est pas un JSON valide${where}\n      → Cause probable : ${hint}.`;
}

export function parseManifest(raw: unknown): Manifest {
  const r = manifestSchema.safeParse(raw);
  if (!r.success) {
    throw new ManifestError(
      r.error.issues.map((i) => {
        const where = i.path.join(".") || "(racine)";
        const doc = fieldDoc(i.path as (string | number)[]);
        const unknownKeys = i.code === "unrecognized_keys" ? ` (${((i as { keys?: string[] }).keys ?? []).map((k) => `« ${k} »${suggest(i.path as (string | number)[], k)}`).join(", ")})` : "";
        const fix = doc ? `\n      → ${doc.help}${doc.example ? `  Exemple : ${doc.example}` : ""}` : "";
        return i.code === "unrecognized_keys" ? `${where} : champ non reconnu${unknownKeys}` : `${where} : ${frenchIssue(i.message)}${fix}`;
      }),
    );
  }
  return r.data;
}

/** Champ mal orthographié : le plus proche parmi les champs connus au même niveau. */
function suggest(parent: (string | number)[], key: string): string {
  const prefix = parent.map((p) => (typeof p === "number" ? "*" : p)).join(".");
  const siblings = Object.keys(FIELDS)
    .filter((k) => (prefix ? k.startsWith(`${prefix}.`) : !k.includes(".")) && k.slice(prefix ? prefix.length + 1 : 0).split(".").length === 1)
    .map((k) => k.slice(prefix ? prefix.length + 1 : 0));
  const dist = (a: string, b: string) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
    for (let j = 1; j <= b.length; j++) d[0]![j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length]![b.length]!;
  };
  const best = siblings.map((k) => [k, dist(key.toLowerCase(), k.toLowerCase())] as const).sort((x, y) => x[1] - y[1])[0];
  return best && best[1] <= Math.max(2, Math.floor(key.length / 3)) ? ` : vouliez-vous dire « ${best[0]} » ?` : " : champ inconnu";
}

/** Messages génériques de zod, en français clair. */
function frenchIssue(m: string): string {
  if (/^Invalid input: expected string, received undefined/.test(m) || /Required/.test(m)) return "champ obligatoire manquant";
  const exp = /^Invalid input: expected (\w+), received (\w+)/.exec(m);
  if (exp) return `valeur de type ${exp[2]} au lieu de ${exp[1] === "string" ? "texte" : exp[1] === "number" ? "nombre" : exp[1] === "array" ? "liste [ … ]" : exp[1] === "object" ? "objet { … }" : exp[1] === "boolean" ? "true ou false" : exp[1]}`;
  if (/^Invalid option: expected one of/.test(m)) return `valeur non autorisée (${m.replace(/^Invalid option: expected one of /, "possibles : ")})`;
  const big = /^Too big: expected (\w+) to have <=?(\d+)/.exec(m);
  if (big) return `trop long (${big[2]} ${big[1] === "string" ? "caractères" : "éléments"} au maximum)`;
  const small = /^Too small: expected (\w+) to have >=?(\d+)/.exec(m);
  if (small) return `trop court (${small[2]} ${small[1] === "string" ? "caractères" : "éléments"} au minimum)`;
  const tooBigNum = /^Too big: expected number to be <=?([\d.]+)/.exec(m);
  if (tooBigNum) return `trop grand (${tooBigNum[1]} au maximum)`;
  const tooSmallNum = /^Too small: expected number to be >=?([\d.]+)/.exec(m);
  if (tooSmallNum) return `trop petit (${tooSmallNum[1]} au minimum)`;
  if (/^Unrecognized key/.test(m)) return "champ non reconnu";
  if (/^Invalid URL/.test(m)) return "adresse invalide (https://…)";
  return m;
}

/** "file:chemin" → contenu du fichier (relatif au dossier du manifeste) ; sinon la valeur telle quelle. */
export async function resolveText(dir: string, value: string | undefined): Promise<string | undefined> {
  if (value === undefined) return undefined;
  if (!value.startsWith("file:")) return value;
  const file = path.resolve(dir, value.slice(5).trim());
  try {
    return (await readFile(file, "utf8")).trim();
  } catch {
    throw new ManifestError([`fichier introuvable : ${value.slice(5).trim()}`]);
  }
}

export const isRemote = (src: string) => /^https?:\/\//i.test(src) || src.startsWith("/api/v1/files/");

export const decimalsOf = (currency: string) => (currency === "SOL" ? 9 : currency === "USDC" ? 6 : 2);

/** Montant en unités mineures (chaîne) → décimal lisible, sans flottant. */
export function toDecimal(minor: string | number | bigint, currency: string): string {
  const d = decimalsOf(currency);
  const s = BigInt(minor).toString().padStart(d + 1, "0");
  const whole = s.slice(0, -d) || "0";
  const frac = s.slice(-d).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

/** Décimal → unités mineures (chaîne), sans flottant. */
export function toMinor(decimal: string, currency: string): string {
  const d = decimalsOf(currency);
  const [whole = "0", frac = ""] = decimal.split(".");
  if (frac.length > d) throw new ManifestError([`trop de décimales pour ${currency} (${d} au maximum) : ${decimal}`]);
  return (BigInt(whole) * 10n ** BigInt(d) + BigInt((frac.padEnd(d, "0")) || "0")).toString();
}
