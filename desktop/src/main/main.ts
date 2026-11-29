import { app, BrowserWindow, clipboard, crashReporter, dialog, ipcMain, net, protocol, safeStorage, shell } from "electron";
import { appendFileSync, mkdirSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import QRCode from "qrcode";
import { z } from "zod";
import { ApiError, describe as describeError } from "../../../cli/src/api";
import { ADJUSTABLE, CHANNELS, type AppEvent, type AppInfo, type Channel, type RunOutput } from "../shared/ipc";
import * as store from "./store";
import { api, cancelLogin, ensureDevice, logout, refreshUser, startLogin } from "./session";
import { contentKeyFor, removeInstall, signingConfigured, syncLibrary, verifiedManifest, wantedFiles } from "./library";
import { cancel as cancelDownload, install, onProgress } from "./downloads";
import { cleanRuntime, decryptPackage, purgeAllRuntime } from "./runtime-files";
import { closeAllLlama, closeLlama, gpuInfo, openLlama, promptLlama, ramGb, resetLlama, runUi, stopLlama, type LlamaConfig } from "./engine-llama";
import { variantsOf } from "./variants";
import { checkForUpdate, installUpdate, onUpdateProgress } from "./updater";
import { addPersonalFile, cancelPersonal, downloadPersonal, listPersonal, readMeta, removePersonal, renamePersonal, wipePersonal } from "./personal";
import { rm } from "node:fs/promises";
import { loadManifest } from "../../../cli/src/manifest";
import { deploy } from "../../../cli/src/deploy";
import { closeAllWeb, closeWeb, openWeb, runWeb } from "./engine-web";
import { publish } from "./publish";
import { assertSecureUrl, hardenProcess, hardenSessions, isOpenableUrl, rendererCsp } from "./hardening";

declare const __APP_VERSION__: string;

/**
 * ai_Reveal pour le bureau. Fenêtre principale sans accès au système (bac à sable, isolation du
 * contexte) : toutes les opérations passent par des canaux validés du processus principal.
 */

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: "aimpkg", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// Tests automatisés : dossier de données séparé (jamais celui de l'utilisateur).
// Dossier de données conservé sous l'ancien nom de l'app : renommer l'app ne fait perdre ni la
// connexion, ni les IA installées, ni les modèles téléchargés.
app.setPath("userData", process.env.AIMARKET_USER_DATA || path.join(app.getPath("appData"), "AI MARKET"));

hardenProcess();

if (!app.requestSingleInstanceLock()) app.quit();

// Diagnostic : rapports de plantage conservés sur ce PC uniquement (jamais envoyés), erreurs du processus principal journalisées.
crashReporter.start({ uploadToServer: false });
function logMain(kind: string, e: unknown) {
  try {
    const dir = path.join(app.getPath("userData"), "logs");
    mkdirSync(dir, { recursive: true });
    appendFileSync(path.join(dir, "main.log"), `${new Date().toISOString()} ${kind} ${e instanceof Error ? `${e.message}
${e.stack}` : String(e)}
`);
  } catch {
    /* journal indisponible */
  }
}
process.on("uncaughtException", (e) => logMain("uncaughtException", e));
process.on("unhandledRejection", (e) => logMain("unhandledRejection", e));
app.on("render-process-gone", (_e, _wc, details) => logMain("render-process-gone", JSON.stringify(details)));
app.on("child-process-gone", (_e, details) => logMain("child-process-gone", JSON.stringify(details)));

let win: BrowserWindow | null = null;
const RENDERER = path.join(__dirname, "renderer");

function send(event: AppEvent, payload: unknown) {
  if (win && !win.isDestroyed()) win.webContents.send(event, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: "#ffffff",
    title: "ai_Reveal",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      spellcheck: false,
      // App installée : pas d'outils de développement.
      devTools: !app.isPackaged || process.env.AIMARKET_ALLOW_DEBUG === "1",
    },
  });
  win.once("ready-to-show", () => win?.show());
  void win.loadURL("app://bundle/index.html");
}

/* ─── Canaux ───────────────────────────────────────────────────────── */

const handlers: Partial<Record<Channel, (payload: unknown) => Promise<unknown>>> = {};
const handle = <T extends z.ZodType>(channel: Channel, schema: T, fn: (p: z.infer<T>) => Promise<unknown>) => {
  handlers[channel] = async (payload) => fn(schema.parse(payload ?? {}));
};
const none = z.object({}).passthrough();

handle("app:info", none, async (): Promise<AppInfo> => {
  const user = await refreshUser();
  if (user && !store.getDevice()?.id) await ensureDevice().catch(() => null);
  return {
    version: __APP_VERSION__, serverUrl: store.getServer(), modelsDir: store.modelsDir(), user, deviceId: store.getDevice()?.id ?? null,
    gpu: await gpuInfo(), ramGb: ramGb(), signingConfigured: signingConfigured(),
    encryptionAvailable: safeStorage.isEncryptionAvailable(), packaged: app.isPackaged,
  };
});

handle("app:open", z.object({ url: z.string().url().max(2000) }), async ({ url }) => {
  // Uniquement les pages du serveur (signature du wallet, paiement) et l'explorateur Solana.
  if (!isOpenableUrl(url, store.getServer())) throw new Error("url_not_allowed");
  if (process.env.AIMARKET_NO_EXTERNAL === "1") return { ok: true, skipped: true }; // tests automatisés
  await shell.openExternal(url);
  return { ok: true };
});

handle("auth:start", none, async () => startLogin((r) => send("auth:done", r)));
handle("auth:cancel", none, async () => (cancelLogin(), { ok: true }));
handle("auth:logout", none, async () => {
  await closeAllSessions();
  // La clé est révoquée sur le serveur, pas seulement oubliée sur ce PC.
  await api().post("/api/v1/me/api-key/revoke").catch(() => null);
  logout();
  return { ok: true };
});

handle("settings:set", z.object({ serverUrl: z.string().url().optional(), lang: z.enum(["fr", "en"]).optional() }), async ({ serverUrl, lang }) => {
  if (lang) {
    store.load().lang = lang;
    store.save();
  }
  if (serverUrl && serverUrl.replace(/\/+$/, "") !== store.getServer()) {
    assertSecureUrl(serverUrl);
    logout();
    store.setServer(serverUrl);
  }
  return { ok: true };
});
handle("settings:pickModelsDir", none, async () => {
  const r = await dialog.showOpenDialog(win!, { title: store.tr("Dossier des modèles", "Models folder"), properties: ["openDirectory", "createDirectory"] });
  if (r.canceled || !r.filePaths[0]) return null;
  store.setModelsDir(r.filePaths[0]);
  return r.filePaths[0];
});

handle("catalog:search", z.object({ q: z.string().max(100).optional(), page: z.number().int().min(1).max(500).optional() }), async ({ q, page }) => {
  const params = new URLSearchParams({ delivery: "LOCAL", ...(q ? { q } : {}), ...(page ? { page: String(page) } : {}) });
  return api().request("GET", `/api/v1/products?${params}`, undefined, { auth: false });
});
handle("catalog:product", z.object({ slug: z.string().max(120) }), async ({ slug }) => api().request("GET", `/api/v1/products/${encodeURIComponent(slug)}`, undefined, { auth: false }));

handle("orders:create", z.object({ planId: z.string().max(40), free: z.boolean(), renewSubscriptionId: z.string().max(40).optional() }), async ({ planId, free, renewSubscriptionId }) => {
  const r = await api().post<{ order: { id: string; status: string }; pay?: { browserUrl: string; solanaPayUrl: string; mobileReachable: boolean } }>("/api/v1/orders", { planId, provider: free ? "FREE" : "SOLANA", ...(renewSubscriptionId ? { renewSubscriptionId } : {}) });
  const qr = r.pay ? await QRCode.toDataURL(r.pay.solanaPayUrl, { margin: 1, width: 360, color: { dark: "#0a0a0a", light: "#ffffff" } }) : null;
  return { ...r, qr };
});
handle("orders:status", z.object({ id: z.string().max(40) }), async ({ id }) => api().get(`/api/v1/orders/${id}`));

handle("library:list", none, async () => syncLibrary());
handle("library:install", z.object({ packageId: z.string().max(40) }), async ({ packageId }) => {
  const p = store.packages()[packageId];
  if (!p) throw new Error("not_in_library");
  const manifest = verifiedManifest(p.manifest, p.signature);
  const wanted = await wantedFiles(manifest, packageId);
  void install(packageId, manifest, { server: store.getServer(), apiKey: store.getApiKey()! }, wanted).then(() => send("library:changed", {}));
  return { ok: true };
});
// Choix d'une autre variante : seule celle-ci sera téléchargée (l'ancienne est supprimée après).
handle("library:selectVariant", z.object({ packageId: z.string().max(40), fileId: z.string().max(40) }), async ({ packageId, fileId }) => {
  const p = store.packages()[packageId];
  if (!p) throw new Error("not_in_library");
  const manifest = verifiedManifest(p.manifest, p.signature);
  if (!variantsOf(manifest).some((v) => v.fileId === fileId)) throw new Error("variant_unknown");
  store.putPackage(packageId, { ...p, variant: fileId, installed: Boolean(p.files[fileId]?.done) && p.installed });
  send("library:changed", {});
  return { ok: true };
});
handle("library:cancel", z.object({ packageId: z.string().max(40) }), async ({ packageId }) => (cancelDownload(packageId), { ok: true }));
handle("library:remove", z.object({ packageId: z.string().max(40) }), async ({ packageId }) => {
  await removeInstall(packageId);
  send("library:changed", {});
  return { ok: true };
});

/* ─── Exécution locale ─────────────────────────────────────────────── */

/** Sessions d'exécution : IA installées, ou essai d'un modèle par son développeur (packageId null). */
const runSessions = new Map<string, { packageId: string | null; runtime: "LLAMA_CPP" | "WEB" }>();

handle("run:start", z.object({ packageId: z.string().max(40) }), async ({ packageId }) => {
  const p = store.packages()[packageId];
  if (!p?.installed) throw new Error("not_installed");
  const manifest = verifiedManifest(p.manifest, p.signature);
  const sessionId = randomUUID();
  send("run:status", { sessionId, packageId, phase: "licence" });
  const { key, licence } = await contentKeyFor(packageId);
  send("run:status", { sessionId, packageId, phase: "decrypt", done: 0, total: 1 });
  // Seuls les fichiers de la variante choisie sont déchiffrés.
  const wanted = await wantedFiles(manifest, packageId);
  if (![...wanted].every((id) => p.files[id]?.done)) throw new Error("not_installed");
  const dir = await decryptPackage(packageId, manifest, key, (done, total) => send("run:status", { sessionId, packageId, phase: "decrypt", done, total }), wanted);
  key.fill(0);
  send("run:status", { sessionId, packageId, phase: "load" });
  const cfg = manifest.config as LlamaConfig & { entry?: string; gpu?: boolean; input?: string; output?: string };
  try {
    if (manifest.runtime === "LLAMA_CPP") {
      const model = manifest.files.find((f) => f.role === "MODEL" && wanted.has(f.id))!;
      const info = await openLlama(sessionId, path.join(dir, ...model.path.split("/")), cfg);
      runSessions.set(sessionId, { packageId, runtime: "LLAMA_CPP" });
      store.touchRecent(`pkg:${packageId}`, p.productName);
      send("run:status", { sessionId, packageId, phase: "ready" });
      return { sessionId, runtime: "LLAMA_CPP", io: { input: "messages", output: cfg.jsonSchema ? "json" : "text" }, info, ui: runUi(cfg), licenceValidUntil: licence.validUntil };
    }
    await openWeb(sessionId, packageId, dir, cfg, path.join(__dirname, "sandbox-preload.js"), (message) => send("run:status", { sessionId, packageId, phase: "load", message }));
    runSessions.set(sessionId, { packageId, runtime: "WEB" });
    store.touchRecent(`pkg:${packageId}`, p.productName);
    send("run:status", { sessionId, packageId, phase: "ready" });
    return { sessionId, runtime: "WEB", io: { input: cfg.input ?? "text", output: cfg.output ?? "text" }, info: null, ui: { starters: cfg.starters ?? [], presets: [], adjustable: [], defaults: {}, json: false }, licenceValidUntil: licence.validUntil };
  } catch (e) {
    await cleanRuntime(packageId);
    throw e;
  }
});

const inputSchema = z.unknown().refine((v) => v === undefined || JSON.stringify(v).length <= 30 * 1024 * 1024, "input_too_large");
/** Réglages de l'utilisateur : bornés ici, puis appliqués seulement s'ils sont autorisés par le paquet. */
const paramsSchema = z
  .object({
    temperature: z.number().min(0).max(2).optional(),
    topP: z.number().min(0).max(1).optional(),
    topK: z.number().int().min(1).max(1000).optional(),
    minP: z.number().min(0).max(1).optional(),
    repeatPenalty: z.number().min(1).max(2).optional(),
    maxTokens: z.number().int().min(1).max(32_768).optional(),
    seed: z.number().int().min(0).max(2_147_483_647).optional(),
  })
  .strict();
handle("run:send", z.object({ sessionId: z.string().uuid(), text: z.string().max(100_000).optional(), input: inputSchema.optional(), params: paramsSchema.optional() }), async ({ sessionId, text, input, params }): Promise<RunOutput> => {
  const s = runSessions.get(sessionId);
  if (!s) throw new Error("session_closed");
  if (s.runtime === "LLAMA_CPP") {
    const answer = await promptLlama(sessionId, text ?? "", (t) => send("run:token", { sessionId, text: t }), params);
    return answer.json !== undefined ? { type: "json", data: answer.json, text: answer.text } : { type: "text", text: answer.text };
  }
  return runWeb(sessionId, input ?? text ?? "");
});
handle("run:reset", z.object({ sessionId: z.string().uuid(), presetId: z.string().max(32).optional(), systemPrompt: z.string().max(20_000).optional() }), async ({ sessionId, presetId, systemPrompt }) => {
  const s = runSessions.get(sessionId);
  if (!s) throw new Error("session_closed");
  if (s.runtime !== "LLAMA_CPP") return { ok: true };
  return resetLlama(sessionId, { presetId, systemPrompt });
});
handle("run:stop", z.object({ sessionId: z.string().uuid() }), async ({ sessionId }) => (stopLlama(sessionId), { ok: true }));
handle("run:close", z.object({ sessionId: z.string().uuid() }), async ({ sessionId }) => {
  const s = runSessions.get(sessionId);
  if (!s) return { ok: true };
  runSessions.delete(sessionId);
  if (s.runtime === "LLAMA_CPP") await closeLlama(sessionId);
  else closeWeb(sessionId);
  if (s.packageId && ![...runSessions.values()].some((x) => x.packageId === s.packageId)) await cleanRuntime(s.packageId);
  return { ok: true };
});

async function closeAllSessions() {
  await closeAllLlama();
  closeAllWeb();
  runSessions.clear();
  await purgeAllRuntime();
}

/* ─── Publication ──────────────────────────────────────────────────── */

const pickedFiles = new Set<string>();
/** Fichier de modèle utilisable par la publication : choisi, déposé, ou déjà dans « Mes modèles ». */
const allowedModel = (abs: string) => pickedFiles.has(abs) || listPersonal().some((m) => path.resolve(m.path) === abs);
const pickedFolders = new Set<string>();

handle("studio:products", none, async () => api().get("/api/v1/studio/products"));
handle("studio:pickFile", none, async () => {
  const r = await dialog.showOpenDialog(win!, { title: "Modèle GGUF", properties: ["openFile"], filters: [{ name: "Modèles GGUF", extensions: ["gguf"] }] });
  const file = r.canceled ? null : r.filePaths[0] ?? null;
  if (file) pickedFiles.add(path.resolve(file));
  return file;
});
// Plusieurs fichiers GGUF : variantes d'un même modèle (quantifications).
/**
 * Tests automatisés de l'app NON installée uniquement : fichiers « choisis » sans boîte de dialogue
 * (AIMARKET_TEST_PICK, chemins séparés par « ; »). Ignoré par l'app installée.
 */
const testPick = (kind: "gguf" | "folder" = "gguf") => {
  if (app.isPackaged || !process.env.AIMARKET_TEST_PICK) return null;
  const all = process.env.AIMARKET_TEST_PICK.split(";").filter(Boolean);
  return all.filter((p) => /\.gguf$/i.test(p) === (kind === "gguf"));
};

handle("studio:pickModels", none, async () => {
  const preset = testPick();
  const r = preset ? { canceled: false, filePaths: preset } : await dialog.showOpenDialog(win!, { title: store.tr("Modèles GGUF (une ou plusieurs variantes)", "GGUF models (one or more variants)"), properties: ["openFile", "multiSelections"], filters: [{ name: "Modèles GGUF", extensions: ["gguf"] }] });
  if (r.canceled) return [];
  const out: { path: string; size: number }[] = [];
  for (const f of r.filePaths.slice(0, 8)) {
    const abs = path.resolve(f);
    pickedFiles.add(abs);
    out.push({ path: abs, size: (await stat(abs)).size });
  }
  return out;
});
handle("studio:pickFolder", none, async () => {
  const r = await dialog.showOpenDialog(win!, { title: store.tr("Dossier de l'IA (code JS et fichiers)", "AI folder (JS code and files)"), properties: ["openDirectory"] });
  const folder = r.canceled ? null : r.filePaths[0] ?? null;
  if (folder) pickedFolders.add(path.resolve(folder));
  return folder;
});
handle("studio:publish", z.object({ form: z.record(z.string(), z.unknown()) }), async ({ form }) => {
  // L'interface ne peut faire lire que des fichiers choisis par l'utilisateur dans la boîte de dialogue.
  const models = Array.isArray(form.variants) ? (form.variants as { path?: unknown }[]).map((v) => (typeof v?.path === "string" ? path.resolve(v.path) : "")) : [];
  const folder = typeof form.folder === "string" ? path.resolve(form.folder) : null;
  if (models.some((m) => !allowedModel(m)) || (folder && !pickedFolders.has(folder))) throw new Error("path_not_picked");
  const ev = (type: string, message: string, extra: Record<string, unknown> = {}) => send("publish:event", { type, message, ...extra });
  return publish(form as never, {
    step: (m) => ev("step", m),
    ok: (m) => ev("ok", m),
    warn: (m) => ev("warn", m),
    progress: (label, done, total) => ev("progress", label, { done, total }),
    summary: (s) => ev("summary", s.name, s),
  });
});

/**
 * Essai d'un modèle avant publication : le fichier choisi est chargé tel quel (non chiffré, il est
 * sur le PC du développeur) avec la configuration du formulaire. Même moteur que chez les acheteurs.
 */
const tryConfig = z
  .object({
    contextSize: z.number().int().min(512).max(262_144).optional(),
    systemPrompt: z.string().max(20_000).optional(),
    stop: z.array(z.string().min(1).max(50)).max(8).optional(),
    userAdjustable: z.array(z.enum(ADJUSTABLE)).optional(),
    presets: z.array(z.object({ id: z.string().regex(/^[a-z0-9-]{1,32}$/), label: z.string().min(1).max(60), systemPrompt: z.string().max(20_000) })).max(12).optional(),
    starters: z.array(z.string().max(200)).max(6).optional(),
    jsonSchema: z.record(z.string(), z.unknown()).optional(),
  })
  .merge(paramsSchema);
handle("studio:try", z.object({ modelPath: z.string().max(1000), config: tryConfig }), async ({ modelPath, config }) => {
  const model = path.resolve(modelPath);
  if (!allowedModel(model)) throw new Error("path_not_picked");
  const sessionId = randomUUID();
  const info = await openLlama(sessionId, model, config);
  runSessions.set(sessionId, { packageId: null, runtime: "LLAMA_CPP" });
  return { sessionId, runtime: "LLAMA_CPP", io: { input: "messages", output: config.jsonSchema ? "json" : "text" }, info, ui: runUi(config) };
});
handle("studio:inspect", z.object({ path: z.string().max(1000) }), async ({ path: file }) => {
  const abs = path.resolve(file);
  if (!allowedModel(abs)) throw new Error("path_not_picked");
  return readMeta(abs).catch((e: Error) => {
    throw new Error(e.message.includes("GGUF") ? "not_gguf" : e.message);
  });
});
handle("studio:versions", z.object({ productId: z.string().max(40) }), async ({ productId }) => api().get(`/api/v1/studio/products/${productId}/packages`));
handle("studio:rollback", z.object({ productId: z.string().max(40), version: z.string().max(20) }), async ({ productId, version }) => api().post(`/api/v1/studio/products/${productId}/rollback`, { version }));

/* ─── Confort ──────────────────────────────────────────────────────── */

// Mises à jour de l'app (annonce signée par la plateforme, installateur vérifié).
handle("app:checkUpdate", none, async () => checkForUpdate());
handle("app:installUpdate", none, async () => installUpdate());
handle("app:copy", z.object({ text: z.string().max(2_000_000) }), async ({ text }) => (clipboard.writeText(text), { ok: true }));
handle("app:recent", none, async () => store.load().recent ?? []);

/* ─── Modèles personnels (usage privé, sans publication) ───────────── */

handle("personal:list", none, async () => listPersonal());
handle("personal:pickFile", none, async () => {
  const preset = testPick();
  const r = preset ? { canceled: false, filePaths: preset } : await dialog.showOpenDialog(win!, { title: store.tr("Ajouter un modèle GGUF", "Add a GGUF model"), properties: ["openFile", "multiSelections"], filters: [{ name: "Modèles GGUF", extensions: ["gguf"] }] });
  if (r.canceled) return [];
  const added = [];
  for (const f of r.filePaths.slice(0, 20)) added.push(await addPersonalFile(f));
  return added;
});
handle("personal:addDropped", z.object({ paths: z.array(z.string().max(1000)).max(20) }), async ({ paths }) => {
  const added = [];
  for (const raw of paths) {
    const abs = path.resolve(raw);
    // Uniquement des fichiers réellement déposés dans la fenêtre (enregistrés par le pont).
    if (!pickedFiles.has(abs)) throw new Error("path_not_picked");
    added.push(await addPersonalFile(abs));
  }
  return added;
});
handle("personal:addUrl", z.object({ url: z.string().url().max(2000), sha256: z.string().regex(/^[0-9a-fA-F]{64}$/).optional() }), async ({ url, sha256 }) => downloadPersonal(url, sha256, (p) => send("personal:progress", p)));

/**
 * Effacer toutes les données de cet appareil : sessions fermées, clé du compte révoquée sur le
 * serveur, appareil retiré, IA installées et modèles téléchargés supprimés, réglages remis à zéro.
 * Les fichiers de l'utilisateur ajoutés à « Mes modèles » restent à leur place.
 */
handle("app:wipe", z.object({ confirm: z.literal(true) }), async () => {
  await closeAllSessions();
  const deviceId = store.getDevice()?.id;
  if (deviceId) await api().request("DELETE", `/api/v1/devices/${deviceId}`).catch(() => null);
  await api().post("/api/v1/me/api-key/revoke").catch(() => null);
  for (const id of Object.keys(store.packages())) await rm(path.join(store.modelsDir(), id), { recursive: true, force: true });
  await wipePersonal();
  await rm(path.join(app.getPath("userData"), "aimarket.json"), { force: true });
  app.relaunch();
  app.exit(0);
  return { ok: true };
});
handle("personal:cancel", z.object({ id: z.string().uuid() }), async ({ id }) => (cancelPersonal(id), { ok: true }));
handle("personal:remove", z.object({ id: z.string().uuid() }), async ({ id }) => (await removePersonal(id), { ok: true }));
handle("personal:rename", z.object({ id: z.string().uuid(), name: z.string().min(1).max(80) }), async ({ id, name }) => (renamePersonal(id, name), { ok: true }));
handle("personal:start", z.object({ id: z.string().uuid(), contextSize: z.number().int().min(512).max(131_072).optional() }), async ({ id, contextSize }) => {
  const m = listPersonal().find((x) => x.id === id);
  if (!m) throw new Error("model_missing");
  const sessionId = randomUUID();
  // Votre propre modèle : tous les réglages vous sont ouverts.
  const config = { contextSize: contextSize ?? 4096, temperature: 0.7, userAdjustable: ["temperature", "topP", "topK", "minP", "repeatPenalty", "maxTokens", "seed", "systemPrompt"] as const };
  const info = await openLlama(sessionId, m.path, { ...config, userAdjustable: [...config.userAdjustable] });
  runSessions.set(sessionId, { packageId: null, runtime: "LLAMA_CPP" });
  pickedFiles.add(path.resolve(m.path)); // publiable ensuite depuis l'onglet Publier
  store.touchRecent(`personal:${id}`, m.name);
  return { sessionId, runtime: "LLAMA_CPP", io: { input: "messages", output: "text" }, info, ui: runUi({ ...config, userAdjustable: [...config.userAdjustable] }) };
});

/* ─── Publication d'un projet existant (dossier avec aimarket.json) ── */

handle("studio:pickProject", z.object({ folder: z.string().max(1000).optional() }), async ({ folder: dropped }) => {
  let folder: string | null;
  if (dropped) {
    // Dossier glissé dans la fenêtre : seulement s'il a été enregistré par le pont.
    if (!pickedFolders.has(path.resolve(dropped))) throw new Error("path_not_picked");
    folder = dropped;
  } else {
    const preset = testPick("folder");
    const r = preset ? { canceled: false, filePaths: preset } : await dialog.showOpenDialog(win!, { title: store.tr("Dossier du projet (aimarket.json)", "Project folder (aimarket.json)"), properties: ["openDirectory"] });
    folder = r.canceled ? null : r.filePaths[0] ?? null;
  }
  if (!folder) return null;
  const abs = path.resolve(folder);
  const m = await loadManifest(abs); // erreurs du manifeste renvoyées telles quelles
  pickedFolders.add(abs);
  return { folder: abs, name: m.name, version: m.version, runtime: m.local ? m.local.runtime : "connecteur", plans: m.plans.length };
});
handle("studio:publishProject", z.object({ folder: z.string().max(1000), submit: z.boolean() }), async ({ folder, submit }) => {
  const abs = path.resolve(folder);
  if (!pickedFolders.has(abs)) throw new Error("path_not_picked");
  const m = await loadManifest(abs);
  const ev = (type: string, message: string, extra: Record<string, unknown> = {}) => send("publish:event", { type, message, ...extra });
  return deploy(api(), m, { dir: abs, submit, dryRun: false }, {
    step: (x) => ev("step", x),
    ok: (x) => ev("ok", x),
    warn: (x) => ev("warn", x),
    progress: (label, done, total) => ev("progress", label, { done, total }),
    summary: (x) => ev("summary", x.name, x),
  });
});

handle("devices:list", none, async () => api().get("/api/v1/devices"));
handle("devices:revoke", z.object({ id: z.string().max(40) }), async ({ id }) => api().request("DELETE", `/api/v1/devices/${id}`));

/** Erreurs renvoyées à l'interface : un code et un message lisible, jamais une pile d'appels. */
function toClientError(e: unknown) {
  if (e instanceof ApiError) return { code: e.code, message: describeError(e) };
  if (e instanceof z.ZodError) return { code: "invalid_request", message: "Requête invalide" };
  const code = e instanceof Error ? e.message : String(e);
  return { code, message: code };
}

ipcMain.handle("invoke", async (event, channel: unknown, payload: unknown) => {
  // Seule la page de l'app (cadre principal, servi par app://bundle) peut appeler le processus principal.
  if (!win || event.sender.id !== win.webContents.id || event.senderFrame !== win.webContents.mainFrame || !event.senderFrame?.url.startsWith("app://bundle/")) {
    return { ok: false, error: { code: "forbidden", message: "forbidden" } };
  }
  if (typeof channel !== "string" || !(CHANNELS as readonly string[]).includes(channel)) return { ok: false, error: { code: "unknown_channel", message: "unknown_channel" } };
  try {
    return { ok: true, data: await handlers[channel as Channel]!(payload) };
  } catch (e) {
    return { ok: false, error: toClientError(e) };
  }
});

// Fichiers glissés dans la fenêtre : chemins obtenus par le pont à partir des vrais fichiers déposés.
ipcMain.handle("dropped", async (event, paths: unknown) => {
  if (!win || event.sender.id !== win.webContents.id || event.senderFrame !== win.webContents.mainFrame) return [];
  if (!Array.isArray(paths)) return [];
  const out = [];
  for (const raw of paths.slice(0, 20)) {
    if (typeof raw !== "string" || !raw) continue;
    const abs = path.resolve(raw);
    const info = await stat(abs).catch(() => null);
    if (!info) continue;
    if (info.isDirectory()) {
      const entries = await readdir(abs).catch(() => [] as string[]);
      const project = entries.includes("aimarket.json");
      pickedFolders.add(abs);
      out.push({ path: abs, size: 0, kind: project ? "project" : "folder" });
    } else if (/\.gguf$/i.test(abs)) {
      pickedFiles.add(abs);
      out.push({ path: abs, size: info.size, kind: "gguf" });
    } else out.push({ path: abs, size: info.size, kind: "other" });
  }
  return out;
});

onProgress((packageId, p) => send("download:progress", { packageId, ...p }));
onUpdateProgress((p) => send("update:progress", p));

app.whenReady().then(async () => {
  await purgeAllRuntime();
  if (!store.clockRolledBack()) store.observeTime(Date.now());
  hardenSessions(() => store.getServer());
  // L'interface est servie depuis le paquet de l'app uniquement, avec sa politique de contenu.
  protocol.handle("app", async (req) => {
    const url = new URL(req.url);
    if (url.hostname !== "bundle") return new Response("", { status: 404 });
    const file = path.join(RENDERER, decodeURIComponent(url.pathname));
    if (!file.startsWith(RENDERER + path.sep)) return new Response("", { status: 403 });
    const res = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(res.headers);
    headers.set("content-security-policy", rendererCsp(store.getServer()));
    headers.set("x-content-type-options", "nosniff");
    return new Response(res.body, { status: res.status, headers });
  });
  createWindow();
});

app.on("second-instance", () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.on("window-all-closed", () => app.quit());
app.on("before-quit", (e) => {
  if (runSessions.size === 0) return;
  e.preventDefault();
  void closeAllSessions().finally(() => {
    runSessions.clear();
    app.quit();
  });
});
