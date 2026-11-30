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
  "program:get",
  "program:apply",
  "program:withdraw",
  "program:code",
  "program:redeem",
  "codes:list",
  "codes:save",
  "add:pick",
  "add:detect",
  "add:hfList",
  "add:hfDownload",
  "add:prepare",
  "catalog:categories",
  "catalog:me",
  "catalog:favorite",
  "catalog:review",
  "catalog:report",
  "me:favorites",
  "me:purchases",
  "me:recommendations",
  "chat:list",
  "chat:get",
  "chat:save",
  "chat:delete",
  "chat:clear",
  "run:history",
  "app:online",
  "add:cancelPrepare",
] as const;
export type Channel = (typeof CHANNELS)[number];

export const EVENTS = ["auth:done", "download:progress", "run:status", "run:token", "publish:event", "library:changed", "personal:progress", "update:progress", "prepare:progress"] as const;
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
  encryptionAvailable: boolean;
  packaged: boolean;
  saveChats: boolean;
}

export type InstallState = "none" | "downloading" | "verifying" | "installed" | "error";

export type Verification = "auto" | "manual" | null;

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
  offline?: boolean;
}

export interface RunOutput {
  stats?: { tokens: number; ms: number };
  type: "text" | "image" | "json" | "audio";
  text?: string;
  dataUrl?: string;
  data?: unknown;
}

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

export interface RunUi {
  starters: string[];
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
  variants?: { path: string; label: string; fromSource?: boolean }[];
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

export interface PersonalModelInfo {
  origin?: { type: string; repo?: string; url?: string };
  id: string;
  name: string;
  path: string;
  size: number;
  addedAt: string;
  source: "file" | "url" | "converted";
  url?: string;
  sha256?: string;
  meta?: ModelMeta;
}

export interface ModelMeta {
  name: string | null;
  architecture: string | null;
  quantization: string | null;
  contextLength: number | null;
  license: string | null;
  hasChatTemplate: boolean;
}

export type Unsupported = "safetensors" | "pytorch" | "onnx" | "split" | "mmproj" | "not_gguf" | "empty" | "unknown" | "archive_invalid" | "archive_too_large";

export interface Generation { temperature?: number; topP?: number; topK?: number; repeatPenalty?: number; maxTokens?: number }
export interface Prefill { name: string; description: string | null; license: string | null; generation: Generation }
export interface ConvertPlan {
  id: string;
  name: string;
  folder: string | null;
  prefill: Prefill;
  fromArchive: boolean;
  mode: "convert" | "gguf";
  repo: string | null;
  tokenizerRepo: string | null;
  arch: string | null;
  sizeBytes: number | null;
  problem: null | "arch" | "tokenizer" | "weights" | "not_found" | "gated" | "network";
  alternatives: string[];
}

export type Source =
  | { kind: "gguf"; files: { path: string; size: number; meta: ModelMeta | null }[]; folder: string | null; fromArchive: boolean; prefill?: Prefill }
  | { kind: "convert"; plan: ConvertPlan }
  | { kind: "project"; folder: string; fromArchive: boolean }
  | { kind: "web"; folder: string; entry: string; files: number; size: number; assets: string[]; fromArchive: boolean }
  | { kind: "unsupported"; path: string; reason: Unsupported; name: string };

export interface HfFile { path: string; size: number; sha256: string | null; kind: "model" | "split" | "mmproj" }
export interface HfListing { repo: string; revision: string; file: string | null; files: HfFile[]; plan?: ConvertPlan | null }

export interface DroppedFile {
  path: string;
  size: number;
  kind: "gguf" | "folder" | "project" | "other";
}
