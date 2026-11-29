import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Api, ApiError } from "./api";
import { readSecret } from "./env-file";
import { isRemote, ManifestError, resolveText, type Manifest, type ManifestPlan } from "./manifest";
import { consoleReporter, type Reporter } from "./report";
import { resolveLocalFiles, syncLocalVersion, type LocalExtras, type ResolvedLocalFile } from "./local";
import { human, inspectGguf } from "./inspect";
import type { ModelSummary } from "../../src/lib/packages/gguf";

/** État local du projet (.aimarket/state.json) : identifiants côté serveur, fichiers déjà envoyés. */
export interface ProjectState {
  url?: string;
  productId?: string;
  connectorId?: string;
  connectorKind?: string;
  connectorProvider?: string;
  secretHash?: string;
  uploads?: Record<string, string>;
}

const stateFile = (dir: string) => path.join(dir, ".aimarket", "state.json");

export async function loadState(dir: string): Promise<ProjectState> {
  try {
    return JSON.parse(await readFile(stateFile(dir), "utf8")) as ProjectState;
  } catch {
    return {};
  }
}

export async function saveState(dir: string, state: ProjectState) {
  await mkdir(path.dirname(stateFile(dir)), { recursive: true });
  await writeFile(stateFile(dir), `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

interface Me { id: string; roles: string[]; displayName: string; wallet: string | null }
interface Category { id: string; slug: string }
interface Provider { id: string; slug: string }
interface Connector { id: string; kind: string; name: string }
interface Plan { id: string; name: string; kind: string; active: boolean }
export interface VersionPackage {
  id: string;
  status: string;
  runtime: string;
  config: Record<string, unknown>;
  checks: { name: string; status: string; detail: string }[];
  reviewNote: string | null;
  files: { id: string; path: string; sha256Plain: string; sha256Encrypted?: string; hosting: string; uploadedBytes: string; encryptedSize: string }[];
}
export interface Version { id: string; version: string; status: string; connectorId: string | null; config: Record<string, unknown>; package: VersionPackage | null }
export interface Product { id: string; slug: string; name: string; status: string; delivery: string; rejectionReason: string | null; activeVersionId: string | null; versions: Version[]; plans: Plan[] }

/** Comparaison stable de deux configurations (clés triées, valeurs absentes ignorées). */
export function sameConfig(a: Record<string, unknown>, b: Record<string, unknown>) {
  const norm = (o: Record<string, unknown>) => JSON.stringify(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "").sort(([x], [y]) => x.localeCompare(y))));
  return norm(a) === norm(b);
}

function planPayload(p: ManifestPlan, order: number, local: boolean) {
  return {
    name: p.name,
    description: p.description,
    kind: p.kind,
    currency: p.currency,
    price: p.kind === "FREE" ? "0" : p.price,
    interval: p.kind === "SUBSCRIPTION" ? p.interval : null,
    trialDays: p.kind === "SUBSCRIPTION" ? p.trialDays : 0,
    unitName: p.unitName,
    minQuantity: p.minQuantity,
    requestQuota: local || p.kind === "USAGE" ? null : p.requestQuota ?? null,
    includedUnits: local ? 0 : p.includedUnits,
    licenseDays: p.kind === "ONE_TIME" ? p.licenseDays ?? null : null,
    seats: p.seats,
    features: p.features,
    apiAccess: local ? false : p.apiAccess,
    active: true,
    sortOrder: order,
  };
}

async function uploadImage(api: Api, dir: string, state: ProjectState, src: string, report: Reporter): Promise<string> {
  if (isRemote(src)) return src;
  const file = path.resolve(dir, src);
  let bytes: Buffer;
  try {
    bytes = await readFile(file);
  } catch {
    throw new ManifestError([`fichier introuvable : ${src}`]);
  }
  const sha = createHash("sha256").update(bytes).digest("hex");
  state.uploads ??= {};
  if (state.uploads[sha]) return state.uploads[sha]!;
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(bytes)]), path.basename(file));
  const r = await api.request<{ url: string }>("POST", "/api/v1/studio/uploads", undefined, { raw: form });
  state.uploads[sha] = r.url;
  report.step(`image envoyée : ${src}`);
  return r.url;
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export interface Prepared {
  description: string;
  documentation?: string;
  systemPrompt?: string;
  secret?: string;
  localFiles?: ResolvedLocalFile[];
  localExtras?: LocalExtras;
  /** En-têtes des modèles GGUF lus sur le disque (affichés par validate). */
  models?: { path: string; summary: ModelSummary & { sizeBytes: number } }[];
  warnings?: string[];
}

/**
 * Vérifications locales, sans réseau : textes « file: », limites du serveur, images, secret,
 * fichiers du modèle. Utilisé par validate et avant chaque deploy.
 */
export async function prepare(dir: string, m: Manifest): Promise<Prepared> {
  const issues: string[] = [];
  const text = async (label: string, value: string | undefined, min: number, max: number) => {
    try {
      const v = await resolveText(dir, value);
      if (v !== undefined && (v.trim().length < min || v.length > max)) issues.push(`${label} : entre ${min} et ${max} caractères (actuellement ${v.trim().length})`);
      return v;
    } catch (e) {
      issues.push(...(e instanceof ManifestError ? e.issues : [String(e)]));
      return undefined;
    }
  };
  const description = await text("description", m.description, 20, 20_000);
  const documentation = await text("documentation", m.documentation, 0, 50_000);
  const systemPrompt = m.local
    ? await text("local.config.systemPrompt", m.local.config.systemPrompt, 0, 20_000)
    : await text("config.systemPrompt", m.config.systemPrompt, 0, 20_000);

  const images = [...(m.logo ? [{ src: m.logo, label: "logo" }] : [])];
  for (const [i, item] of m.media.entries()) {
    const o = typeof item === "string" ? { src: item } : item;
    const video = (o.kind ?? (/\.(mp4|webm)$/i.test(o.src) ? "VIDEO" : "IMAGE")) === "VIDEO";
    if (video && !isRemote(o.src)) issues.push(`media.${i} : les vidéos doivent être des URL https (${o.src})`);
    else if (!video) images.push({ src: o.src, label: `media.${i}` });
  }
  for (const img of images) {
    if (isRemote(img.src)) {
      if (img.src.startsWith("http://")) issues.push(`${img.label} : adresse https obligatoire (${img.src})`);
      continue;
    }
    if (!IMAGE_EXT.test(img.src)) issues.push(`${img.label} : PNG, JPEG, GIF ou WEBP uniquement (${img.src})`);
    const info = await stat(path.resolve(dir, img.src)).catch(() => null);
    if (!info?.isFile()) issues.push(`${img.label} : fichier introuvable (${img.src})`);
    else if (info.size > MAX_IMAGE_BYTES) issues.push(`${img.label} : 5 Mo maximum (${img.src})`);
  }

  let secret: string | undefined;
  if (m.connector?.secretEnv) {
    secret = await readSecret(dir, m.connector.secretEnv);
    if (!secret) issues.push(`connector.secretEnv : variable ${m.connector.secretEnv} introuvable (ni dans l'environnement, ni dans .env)`);
  }
  let localFiles: ResolvedLocalFile[] | undefined;
  const localExtras: LocalExtras = {};
  if (m.local) {
    try {
      localFiles = await resolveLocalFiles(dir, m.local);
    } catch (e) {
      issues.push(...(e instanceof ManifestError ? e.issues : [String(e)]));
    }
    const presets = m.local.config.presets;
    if (presets?.length) {
      localExtras.presets = [];
      for (const [i, p] of presets.entries()) {
        const prompt = await text(`local.config.presets.${i}.systemPrompt`, p.systemPrompt, 1, 20_000);
        localExtras.presets.push({ ...p, systemPrompt: prompt ?? "" });
      }
    }
    const schema = m.local.config.jsonSchema;
    if (typeof schema === "string") {
      const raw = await text("local.config.jsonSchema", schema, 2, 20_000);
      try {
        if (raw !== undefined) localExtras.jsonSchema = JSON.parse(raw) as Record<string, unknown>;
      } catch (e) {
        issues.push(`local.config.jsonSchema : JSON invalide (${(e as Error).message})`);
      }
    } else if (schema) localExtras.jsonSchema = schema;
    if (localExtras.jsonSchema && !["object", "array"].includes(String(localExtras.jsonSchema.type)) && !localExtras.jsonSchema.oneOf && !localExtras.jsonSchema.anyOf && !localExtras.jsonSchema.enum) {
      issues.push("local.config.jsonSchema : le schéma doit décrire un objet ou un tableau (type « object » ou « array »)");
    }
  }
  // IA locale : contrôles faits sur votre PC avant tout envoi (mêmes règles que la vérification du serveur).
  const models: NonNullable<Prepared["models"]> = [];
  const warnings: string[] = [];
  if (m.local?.runtime === "llama.cpp" && localFiles) {
    for (const f of localFiles.filter((x) => x.role === "MODEL")) {
      try {
        models.push({ path: f.path, summary: await inspectGguf(f.src) });
      } catch (e) {
        issues.push(`${f.path} : ${(e as Error).message}\n      → Vérifiez que c'est bien le fichier .gguf du modèle (pas une page HTML ni un fichier .safetensors) et retéléchargez-le si besoin.`);
      }
    }
    if (m.local.card?.license && /COMPL[ÉE]TER/i.test(m.local.card.license)) issues.push(`local.card.license : remplacez « ${m.local.card.license} » par la licence du modèle (voir sa page Hugging Face).
      → Exemple : "license": "apache-2.0"`);
    const declared = m.local.card?.license && !/COMPL[ÉE]TER/i.test(m.local.card.license) ? m.local.card.license : null;
    const inFile = models.find((x) => x.summary.license)?.summary.license ?? null;
    const paid = m.plans.filter((x) => x.kind !== "FREE").length;
    const nc = [declared, inFile].find((l) => l && /\b(nc|non[-_ ]?commercial|research)\b/i.test(l));
    if (nc && paid) issues.push(`local.card.license : licence non commerciale (${nc}) avec ${paid} offre(s) payante(s) : la vérification la refuserait.\n      → Gardez seulement des offres "kind": "FREE", ou choisissez un modèle sous licence commerciale (apache-2.0, mit…).`);
    if (!declared && inFile) warnings.push(`licence inscrite dans le fichier : « ${inFile} ». Ajoutez-la à la fiche : "card": { "license": "${inFile}" }`);
    if (!declared && !inFile) warnings.push(`aucune licence connue : indiquez celle de la page du modèle, "card": { "license": "apache-2.0" } (obligatoire pour vendre).`);
    for (const x of models) {
      const ctx = m.local.config.contextSize;
      if (ctx && x.summary.contextLength && ctx > x.summary.contextLength) issues.push(`local.config.contextSize : ${ctx} dépasse le contexte du modèle (${x.summary.contextLength}).\n      → Mettez au plus "contextSize": ${x.summary.contextLength}`);
    }
    // Le chiffrement écrit une copie de chaque fichier dans .aimarket/build : il faut la place.
    const total = localFiles.reduce((n, f) => n + f.size, 0);
    const free = await import("node:fs/promises").then((fs) => fs.statfs(dir)).then((st) => st.bavail * st.bsize).catch(() => null);
    if (free !== null && free < total + 512 * 1024 * 1024) issues.push(`espace disque insuffisant : le chiffrement a besoin de ${human(total)} libres dans ${dir} (${human(free)} disponibles).\n      → Libérez de la place, ou déplacez le projet sur un autre disque.`);
  }
  if (issues.length) throw new ManifestError(issues);
  return { description: description!, documentation, systemPrompt, secret, localFiles, localExtras, models, warnings };
}

export interface DeployOptions {
  dir: string;
  submit: boolean;
  dryRun: boolean;
  /** IA locale : ne pas attendre la fin des contrôles automatiques. */
  noWait?: boolean;
}

/** Connecteur d'une IA exécutée par la plateforme (le secret n'est renvoyé que s'il a changé). */
async function syncConnector(api: Api, m: Manifest, state: ProjectState, secret: string | undefined, report: Reporter) {
  const c = m.connector!;
  let providerId: string | undefined;
  if (c.kind === "PLATFORM_PROVIDER") {
    const providers = await api.get<Provider[]>("/api/v1/studio/providers");
    const p = providers.find((x) => x.slug === c.provider);
    if (!p) throw new ManifestError([`fournisseur inconnu « ${c.provider} ». Disponibles : ${providers.map((x) => x.slug).join(", ") || "aucun"}`]);
    providerId = p.id;
  }
  const secretHash = secret ? createHash("sha256").update(secret).digest("hex") : undefined;
  const connectorName = c.name ?? `${m.name} · ${c.kind}`.slice(0, 60);
  const connectors = await api.get<Connector[]>("/api/v1/studio/connectors");
  const current = state.connectorId ? connectors.find((x) => x.id === state.connectorId) : undefined;
  // Même type (et même fournisseur partenaire) : mise à jour ; sinon un nouveau connecteur (et donc une nouvelle version).
  const reusable = current && current.kind === c.kind && (c.kind !== "PLATFORM_PROVIDER" || state.connectorProvider === c.provider);
  if (current && reusable) {
    await api.patch(`/api/v1/studio/connectors/${current.id}`, {
      name: connectorName, baseUrl: c.baseUrl ?? null, model: c.model ?? null,
      ...(c.timeoutMs ? { timeoutMs: c.timeoutMs } : {}),
      ...(secret && secretHash !== state.secretHash ? { secret } : {}),
    });
    report.step(`connecteur mis à jour${secret && secretHash !== state.secretHash ? " (nouvelle clé chiffrée côté serveur)" : ""}`);
  } else {
    const created = await api.post<Connector>("/api/v1/studio/connectors", {
      name: connectorName, kind: c.kind, baseUrl: c.baseUrl ?? null, model: c.model ?? null,
      providerId: providerId ?? null, ...(secret ? { secret } : {}), ...(c.timeoutMs ? { timeoutMs: c.timeoutMs } : {}),
    });
    state.connectorId = created.id;
    report.step("connecteur créé");
  }
  state.connectorKind = c.kind;
  state.connectorProvider = c.provider;
  state.secretHash = secretHash;
}

/** Version d'une IA exécutée par la plateforme : configuration figée par numéro de version. */
async function syncRemoteVersion(api: Api, m: Manifest, product: Product, state: ProjectState, systemPrompt: string | undefined, report: Reporter) {
  const config = { systemPrompt, model: m.config.model, maxTokens: m.config.maxTokens, temperature: m.config.temperature };
  const existing = product.versions.find((v) => v.version === m.version);
  if (!existing) {
    await api.post(`/api/v1/studio/products/${product.id}/versions`, {
      version: m.version, changelog: m.changelog, connectorId: state.connectorId,
      config: Object.fromEntries(Object.entries(config).filter(([, v]) => v !== undefined)), activate: true,
    });
    report.step(`version ${m.version} créée et activée`);
    return;
  }
  const same = sameConfig(existing.config, config) && existing.connectorId === state.connectorId;
  if (!same) throw new ManifestError([`la version ${m.version} existe déjà avec une autre configuration : incrémentez « version » dans aimarket.json`]);
  if (existing.id !== product.activeVersionId) {
    await api.post(`/api/v1/studio/products/${product.id}/versions/${existing.id}/activate`);
    report.step(`version ${m.version} réactivée`);
  } else {
    report.step(`version ${m.version} inchangée`);
  }
}

export async function deploy(api: Api, m: Manifest, opts: DeployOptions, report: Reporter = consoleReporter) {
  const { dir } = opts;
  const state = await loadState(dir);
  if (state.url && state.url !== api.base) {
    report.warn(`Ce projet était déployé sur ${state.url} ; déploiement sur ${api.base} (nouveau produit).`);
    delete state.productId;
    delete state.connectorId;
    delete state.uploads;
  }

  // Tout est vérifié localement avant le premier envoi.
  const prepared = await prepare(dir, m);
  for (const w of prepared.warnings ?? []) report.warn(w);
  if (opts.dryRun) {
    report.ok("Manifeste valide, fichiers trouvés. Rien n'a été envoyé (--dry-run).");
    return null;
  }
  const local = Boolean(m.local);

  // 1. Boutique
  const me = await api.get<Me>("/api/v1/me");
  if (!me.roles.includes("CREATOR")) {
    if (!m.store) throw new ManifestError(['ce compte n\'a pas encore de boutique : ajoutez "store": { "handle": "…", "name": "…" } à aimarket.json']);
    await api.post("/api/v1/studio/creator", { handle: m.store.handle, displayName: m.store.name });
    report.ok(`boutique ouverte : /@${m.store.handle}`);
  }

  // 2. Images
  const logoUrl = m.logo ? await uploadImage(api, dir, state, m.logo, report) : undefined;
  const media = [];
  for (const item of m.media) {
    const o = typeof item === "string" ? { src: item } : item;
    const kind = o.kind ?? (/\.(mp4|webm)$/i.test(o.src) ? "VIDEO" : "IMAGE");
    media.push({ kind, url: kind === "VIDEO" ? o.src : await uploadImage(api, dir, state, o.src, report), alt: "alt" in o ? o.alt : undefined });
  }

  // 3. Catégorie
  let categoryId: string | null = null;
  if (m.category) {
    const cats = await api.request<Category[]>("GET", "/api/v1/categories", undefined, { auth: false });
    const cat = cats.find((c) => c.slug === m.category);
    if (!cat) throw new ManifestError([`catégorie inconnue « ${m.category} ». Disponibles : ${cats.map((c) => c.slug).join(", ")}`]);
    categoryId = cat.id;
  }

  // 4. Connecteur (IA exécutée par la plateforme)
  if (!local) await syncConnector(api, m, state, prepared.secret, report);

  // 5. Fiche
  const productBody = {
    name: m.name, tagline: m.tagline, description: prepared.description, type: m.type, categoryId, logoUrl: logoUrl ?? null,
    features: m.features, tags: m.tags, documentation: prepared.documentation ?? null,
    demoEnabled: local ? false : m.demo, apiEnabled: local ? false : m.api, delivery: local ? "LOCAL" : "REMOTE",
  };
  let product: Product | null = null;
  if (state.productId) {
    try {
      product = await api.get<Product>(`/api/v1/studio/products/${state.productId}`);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e;
    }
  }
  if (product) {
    await api.patch(`/api/v1/studio/products/${product.id}`, productBody);
    report.step("fiche produit mise à jour");
  } else {
    const created = await api.post<{ id: string }>("/api/v1/studio/products", productBody);
    state.productId = created.id;
    report.step("produit créé");
  }
  await saveState(dir, { ...state, url: api.base });
  product = await api.get<Product>(`/api/v1/studio/products/${state.productId}`);

  // 6. Version : configuration figée (plateforme) ou paquet chiffré (local)
  let packageStatus: string | null = null;
  if (local) {
    packageStatus = await syncLocalVersion(api, { dir, m, product, files: prepared.localFiles!, systemPrompt: prepared.systemPrompt, extras: prepared.localExtras, wait: !opts.noWait }, report);
  } else {
    await syncRemoteVersion(api, m, product, state, prepared.systemPrompt, report);
  }

  // 7. Offres (associées par nom ; celles retirées du manifeste sont désactivées, jamais supprimées)
  for (const [i, p] of m.plans.entries()) {
    const match = product.plans.find((x) => x.name.toLowerCase() === p.name.toLowerCase());
    if (match) await api.patch(`/api/v1/studio/products/${product.id}/plans/${match.id}`, planPayload(p, i, local));
    else await api.post(`/api/v1/studio/products/${product.id}/plans`, planPayload(p, i, local));
  }
  for (const old of product.plans) {
    if (old.active && !m.plans.some((p) => p.name.toLowerCase() === old.name.toLowerCase())) {
      await api.patch(`/api/v1/studio/products/${product.id}/plans/${old.id}`, { active: false });
      report.warn(`offre « ${old.name} » absente du manifeste : désactivée (les clients existants gardent leur accès)`);
    }
  }
  report.step(`${m.plans.length} offre(s) synchronisée(s)`);

  // 8. Médias
  await api.put(`/api/v1/studio/products/${product.id}/media`, media);

  // 9. Publication
  let status = product.status;
  if (opts.submit) {
    if (status === "PUBLISHED" || status === "PENDING_REVIEW") {
      report.step(`déjà ${status === "PUBLISHED" ? "publié" : "en validation"} : les changements sont en ligne`);
    } else if (packageStatus === "CHECK_FAILED" || packageStatus === "REJECTED") {
      report.warn("publication non demandée : le paquet de cette version n'a pas passé les contrôles");
    } else {
      const r = await api.post<{ status: string }>(`/api/v1/studio/products/${product.id}/submit`);
      status = r.status;
    }
  }
  await saveState(dir, { ...state, url: api.base });

  report.summary({ name: product.name, status, packageStatus, url: `${api.base}/p/${product.slug}`, studio: `${api.base}/studio/products/${product.id}`, submitHint: !opts.submit && status !== "PUBLISHED" && status !== "PENDING_REVIEW" });
  return { productId: product.id, status, packageStatus };
}
