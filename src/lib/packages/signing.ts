import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";

/**
 * Signatures de la plateforme (ed25519) : manifestes de paquets validés et licences.
 * L'app de bureau embarque la clé publique et refuse tout paquet ou licence non signé.
 * Chaque type de document a son préfixe : une signature de licence ne vaut jamais comme
 * signature de paquet, et inversement.
 */

const DOMAIN = {
  package: "aimarket-package-v1\n",
  licence: "aimarket-licence-v1\n",
  /** Annonce d'une nouvelle version de l'app de bureau (version, fichier, taille, empreinte). */
  update: "aimarket-update-v1\n",
} as const;
export type SignedKind = keyof typeof DOMAIN;

/** JSON canonique : clés triées, sans espaces ; bigint en chaîne ; valeurs undefined omises. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "number" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "bigint") return JSON.stringify(value.toString());
  if (typeof value === "string") return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? "null" : canonicalJson(v))).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  throw new TypeError(`valeur non sérialisable : ${typeof value}`);
}

export function generateSigningKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  };
}

export function loadPrivateKey(pkcs8Base64: string): KeyObject {
  const key = createPrivateKey({ key: Buffer.from(pkcs8Base64, "base64"), format: "der", type: "pkcs8" });
  if (key.asymmetricKeyType !== "ed25519") throw new Error("clé de signature : ed25519 attendue");
  return key;
}

export function loadPublicKey(spkiBase64: string): KeyObject {
  const key = createPublicKey({ key: Buffer.from(spkiBase64, "base64"), format: "der", type: "spki" });
  if (key.asymmetricKeyType !== "ed25519") throw new Error("clé publique : ed25519 attendue");
  return key;
}

export const publicKeyOf = (privateKey: KeyObject) => createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("base64");

/** Identifiant d'une clé publique (8 caractères hexadécimaux de l'empreinte de sa forme SPKI). */
export function keyId(publicKey: KeyObject | string): string {
  const der = typeof publicKey === "string" ? Buffer.from(publicKey, "base64") : publicKey.export({ format: "der", type: "spki" });
  return createHash("sha256").update(der).digest("hex").slice(0, 8);
}

/**
 * Signature « <id de clé>.<signature> » : l'app sait quelle clé de confiance utiliser, ce qui permet
 * de changer la clé de la plateforme sans casser les apps installées (elles embarquent la suivante).
 */
export function signDocument(kind: SignedKind, doc: unknown, privateKey: KeyObject): { payload: string; signature: string } {
  const payload = canonicalJson(doc);
  const raw = sign(null, Buffer.from(DOMAIN[kind] + payload, "utf8"), privateKey).toString("base64url");
  return { payload, signature: `${keyId(createPublicKey(privateKey))}.${raw}` };
}

/** Vérifie avec l'une des clés de confiance (signatures historiques sans identifiant comprises). */
export function verifyDocument(kind: SignedKind, payload: string, signature: string, trusted: KeyObject | string | (KeyObject | string)[]): boolean {
  const keys = (Array.isArray(trusted) ? trusted : [trusted]).filter(Boolean);
  const dot = signature.indexOf(".");
  const kid = dot === 8 ? signature.slice(0, 8) : null;
  const raw = kid ? signature.slice(9) : signature;
  for (const k of keys) {
    try {
      const key = typeof k === "string" ? loadPublicKey(k) : k;
      if (kid && keyId(key) !== kid) continue;
      if (verify(null, Buffer.from(DOMAIN[kind] + payload, "utf8"), key, Buffer.from(raw, "base64url"))) return true;
    } catch {
      /* clé suivante */
    }
  }
  return false;
}

/* ─── Documents signés ─────────────────────────────────────────────── */

export interface SignedPackageFile {
  id: string;
  path: string;
  role: "MODEL" | "CODE" | "ASSET";
  size: string;
  encryptedSize: string;
  chunkSize: number;
  sha256Plain: string;
  sha256Encrypted: string;
  hosting: "PLATFORM" | "EXTERNAL";
  url: string | null;
}

/** Ce que la plateforme garantit après validation : contenu exact, moteur, permissions. */
export interface PackageManifest {
  v: 1;
  packageId: string;
  productId: string;
  productSlug: string;
  productName: string;
  version: string;
  runtime: "LLAMA_CPP" | "WEB";
  config: Record<string, unknown>;
  files: SignedPackageFile[];
  /** Variantes d'un modèle (plusieurs GGUF) et ressources mesurées par la vérification : l'app choisit selon le PC. */
  variants?: ManifestVariant[];
  approvedAt: string;
}

export interface ManifestVariant {
  fileId: string;
  label: string;
  sizeBytes: string;
  quantization: string | null;
  minRamGb: number | null;
  minVramGb: number | null;
}

export interface Licence {
  v: 1;
  licenceId: string;
  userId: string;
  deviceId: string;
  packageId: string;
  productId: string;
  /** Au-delà, l'app doit renouveler la licence en ligne (achat remboursé, abonnement échu…). */
  validUntil: string;
  issuedAt: string;
}
