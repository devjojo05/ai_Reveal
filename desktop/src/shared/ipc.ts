/**
 * Contrat entre l'interface (renderer, sans accès au système) et le processus principal.
 * Seuls ces canaux et événements traversent le pont du preload.
 */

export const CHANNELS = [
  "app:info",
  "app:open",
  "auth:start",
  "auth:cancel",
  "auth:logout",
  "settings:set",
  "settings:pickModelsDir",
  "catalog:search",
  "catalog:product",
  "orders:create",
  "orders:status",
  "library:list",
  "library:install",
  "library:cancel",
  "library:remove",
  "library:selectVariant",
  "run:start",
  "run:send",
  "run:stop",
  "run:reset",
  "run:close",
  "studio:products",
  "studio:pickFile",
  "studio:pickModels",
  "studio:pickFolder",
  "studio:publish",
  "studio:try",
  "studio:versions",
  "studio:inspect",
  "studio:rollback",
  "devices:list",
  "devices:revoke",
  "app:copy",
  "app:checkUpdate",
  "app:installUpdate",
  "app:wipe",
  "app:recent",
  "personal:list",
  "personal:pickFile",
  "personal:addDropped",
  "personal:addUrl",
  "personal:cancel",
  "personal:remove",
  "personal:rename",
  "personal:start",
  "studio:pickProject",
  "studio:publishProject",
] as const;
export type Channel = (typeof CHANNELS)[number];

export const EVENTS = ["auth:done", "download:progress", "run:status", "run:token", "publish:event", "library:changed", "personal:progress", "update:progress"] as const;
export type AppEvent = (typeof EVENTS)[number];

export interface UserInfo {
  id: string;
  displayName: string;
  wallet: string | null;
  roles: string[];
}

export interface AppInfo {
  version: string;
  serverUrl: string;
  modelsDir: string;
  user: UserInfo | null;
  deviceId: string | null;
  gpu: { backend: string; vramGb: number | null; devices: string[] } | null;
  ramGb: number;
  signingConfigured: boolean;
  /** Chiffrement du système (DPAPI) disponible pour protéger les clés de ce PC. */
  encryptionAvailable: boolean;
  /** App installée (débogage et fichiers de test désactivés). */
  packaged: boolean;
}

export type InstallState = "none" | "downloading" | "verifying" | "installed" | "error";

/** Badge de vérification : orange (automatique) ou vert (vérifiée aussi par l'équipe). */
export type Verification = "auto" | "manual" | null;

/** Variante d'un modèle (quantification) : l'app conseille celle qui convient à ce PC. */
export interface VariantChoice {
  fileId: string;
  label: string;
  sizeBytes: number;
  quantization: string | null;
  minRamGb: number | null;
  minVramGb: number | null;
  recommended: boolean;
  selected: boolean;
  downloaded: boolean;
}

/** Fiche du modèle publiée par le développeur. */
export interface ModelCard {
  license?: string;
  licenseUrl?: string;
  baseModel?: string;
  languages?: string[];
  intendedUse?: string;
  limitations?: string;
  trainingData?: string;
}

export interface LibraryItem {
  productId: string;
  slug: string;
  name: string;
  tagline: string;
  creator: string;
  logoUrl: string | null;
  owner: boolean;
  verification: Verification;
  access: { plan: string; kind: string; endsAt: string | null; expired?: boolean; renew?: { planId: string; subscriptionId: string } | null } | null;
  packageId: string | null;
  version: string | null;
  runtime: "LLAMA_CPP" | "WEB" | null;
  sizeBytes: number;
  model: Record<string, unknown> | null;
  variants: VariantChoice[];
  card: ModelCard | null;
  install: { state: InstallState; done: number; total: number; error?: string };
  licenceValidUntil: string | null;
}

export interface RunOutput {
  type: "text" | "image" | "json" | "audio";
  text?: string;
  dataUrl?: string;
  data?: unknown;
}

/** Réglages de génération qu'un utilisateur peut modifier (si le développeur l'autorise). */
export const ADJUSTABLE = ["temperature", "topP", "topK", "minP", "repeatPenalty", "maxTokens", "seed", "systemPrompt"] as const;
export type Adjustable = (typeof ADJUSTABLE)[number];

export interface GenerationParams {
  temperature?: number;
  topP?: number;
  topK?: number;
  minP?: number;
  repeatPenalty?: number;
  maxTokens?: number;
  seed?: number;
}

/** Ce que l'interface d'exécution affiche pour une IA llama.cpp. */
export interface RunUi {
  starters: string[];
  /** Modes : température propre au mode (ou celle du paquet). */
  presets: { id: string; label: string; temperature?: number }[];
  adjustable: Adjustable[];
  defaults: GenerationParams & { systemPrompt?: string };
  json: boolean;
}

export interface PublishForm {
  name: string;
  tagline: string;
  description: string;
  type: string;
  runtime: "llama.cpp" | "web";
  /** Un ou plusieurs fichiers GGUF (variantes), choisis dans la boîte de dialogue. */
  variants?: { path: string; label: string }[];
  folder?: string;
  entry?: string;
  input?: "text" | "messages" | "image" | "audio";
  output?: "text" | "image" | "audio" | "json";
  systemPrompt?: string;
  contextSize?: number;
  generation?: GenerationParams & { stop?: string[] };
  userAdjustable?: Adjustable[];
  presets?: { id: string; label: string; systemPrompt: string }[];
  starters?: string[];
  /** Schéma JSON des réponses (texte JSON saisi dans le formulaire). */
  jsonSchema?: string;
  card?: ModelCard;
  minVramGb?: number;
  version: string;
  changelog?: string;
  plans: { name: string; kind: "FREE" | "ONE_TIME" | "SUBSCRIPTION"; price?: string; currency?: "USDC" | "SOL"; interval?: "MONTH" | "YEAR" }[];
  hostingBaseUrl?: string;
  store?: { handle: string; name: string };
  submit: boolean;
}

/** Modèle personnel (ajouté par l'utilisateur, non publié, non vérifié). */
export interface PersonalModelInfo {
  id: string;
  name: string;
  path: string;
  size: number;
  addedAt: string;
  source: "file" | "url";
  url?: string;
  sha256?: string;
  meta?: ModelMeta;
}

/** Lu dans l'en-tête d'un fichier GGUF. */
export interface ModelMeta {
  name: string | null;
  architecture: string | null;
  quantization: string | null;
  contextLength: number | null;
  license: string | null;
  hasChatTemplate: boolean;
}

/** Fichiers glissés dans la fenêtre : chemins réels, obtenus par le pont (jamais saisis par la page). */
export interface DroppedFile {
  path: string;
  size: number;
  kind: "gguf" | "folder" | "project" | "other";
}
