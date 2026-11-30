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
import { contentKeyFor, offlineLibrary, removeInstall, signingConfigured, syncLibrary, verifiedManifest, wantedFiles } from "./library";
import { cancel as cancelDownload, install, onProgress } from "./downloads";
import { cleanRuntime, decryptPackage, purgeAllRuntime } from "./runtime-files";
import { closeAllLlama, closeLlama, gpuInfo, openLlama, promptLlama, ramGb, resetLlama, restoreLlama, runUi, stopLlama, type LlamaConfig } from "./engine-llama";
import { clearConversations, deleteConversation, getConversation, listConversations, saveConversation } from "./conversations";
import { variantsOf } from "./variants";
import { checkForUpdate, installUpdate, onUpdateProgress } from "./updater";
import { addPersonalFile, cancelPersonal, downloadPersonal, listPersonal, readMeta, removePersonal, renamePersonal, wipePersonal } from "./personal";
import { rm } from "node:fs/promises";
import { loadManifest } from "../../../cli/src/manifest";
import { deploy } from "../../../cli/src/deploy";
import { closeAllWeb, closeWeb, openWeb, runWeb } from "./engine-web";
import { publish } from "./publish";
import { detectPaths, hfFiles, hfResolveUrl, wipeImports } from "./sources";
import { cancelPrepare, planForRepo, prepare } from "./projects";
import type { Source } from "../shared/ipc";
import { assertSecureUrl, hardenProcess, hardenSessions, isOpenableUrl, rendererCsp } from "./hardening";

declare const __APP_VERSION__: string;

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: "aimpkg", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

app.setPath("userData", process.env.AIMARKET_USER_DATA || path.join(app.getPath("appData"), "AI MARKET"));

hardenProcess();

if (!app.requestSingleInstanceLock()) app.quit();

crashReporter.start({ uploadToServer: false });
function logMain(kind: string, e: unknown) {
  try {
    const dir = path.join(app.getPath("userData"), "logs");
    mkdirSync(dir, { recursive: true });
    appendFileSync(path.join(dir, "main.log"), `${new Date().toISOString()} ${kind} ${e instanceof Error ? `${e.message}
${e.stack}` : String(e)}
`);
  } catch {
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
      devTools: !app.isPackaged || process.env.AIMARKET_ALLOW_DEBUG === "1",
    },
  });
  win.once("ready-to-show", () => win?.show());
  void win.loadURL("app://bundle/index.html");
}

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
    encryptionAvailable: safeStorage.isEncryptionAvailable(), packaged: app.isPackaged, saveChats: store.load().saveChats !== false,
  };
});

handle("app:open", z.object({ url: z.string().url().max(2000) }), async ({ url }) => {
  if (!isOpenableUrl(url, store.getServer())) throw new Error("url_not_allowed");
  if (process.env.AIMARKET_NO_EXTERNAL === "1") return { ok: true, skipped: true };
  await shell.openExternal(url);
  return { ok: true };
});

handle("auth:start", none, async () => startLogin((r) => send("auth:done", r)));
handle("auth:cancel", none, async () => (cancelLogin(), { ok: true }));
handle("auth:logout", none, async () => {
  await closeAllSessions();
  await api().post("/api/v1/me/api-key/revoke").catch(() => null);
  logout();
  return { ok: true };
});

handle("settings:set", z.object({ serverUrl: z.string().url().optional(), lang: z.enum(["fr", "en"]).optional(), saveChats: z.boolean().optional() }), async ({ serverUrl, lang, saveChats }) => {
  if (saveChats !== undefined) {
    store.load().saveChats = saveChats;
    store.save();
  }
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

handle(
  "catalog:search",
  z.object({
    q: z.string().max(100).optional(),
    page: z.number().int().min(1).max(500).optional(),
    category: z.string().regex(/^[a-z0-9-]{1,60}$/).optional(),
    model: z.enum(["FREE", "ONE_TIME", "SUBSCRIPTION", "USAGE"]).optional(),
    sort: z.enum(["popular", "newest", "rating", "sales", "trending"]).optional(),
  }),
  async ({ q, page, category, model, sort }) => {
    const params = new URLSearchParams({ delivery: "LOCAL", ...(q ? { q } : {}), ...(page ? { page: String(page) } : {}), ...(category ? { category } : {}), ...(model ? { model } : {}), ...(sort ? { sort } : {}) });
    return api().request("GET", `/api/v1/products?${params}`, undefined, { auth: false });
  },
);
const slugSchema = z.string().regex(/^[a-z0-9-]{1,120}$/);
handle("catalog:categories", none, async () => api().request("GET", "/api/v1/categories", undefined, { auth: false }));
handle("catalog:me", z.object({ slug: slugSchema }), async ({ slug }) => api().get(`/api/v1/products/${slug}/me`));
handle("catalog:favorite", z.object({ slug: slugSchema }), async ({ slug }) => api().post(`/api/v1/products/${slug}/favorite`, {}));
handle("catalog:review", z.object({ slug: slugSchema, rating: z.number().int().min(1).max(5), title: z.string().max(120).optional(), body: z.string().max(4000) }), async ({ slug, ...review }) => api().post(`/api/v1/products/${slug}/reviews`, review));
handle(
  "catalog:report",
  z.object({ productId: z.string().max(60), reason: z.enum(["illegal", "ip_infringement", "fraud", "spam", "harmful", "misleading", "other"]), details: z.string().max(2000).optional() }),
  async ({ productId, reason, details }) => api().post("/api/v1/reports", { targetType: "PRODUCT", targetId: productId, reason, ...(details ? { details } : {}) }),
);
handle("me:favorites", none, async () => api().get("/api/v1/me/favorites"));
handle("me:purchases", none, async () => api().get("/api/v1/me/purchases"));
handle("me:recommendations", none, async () => api().get("/api/v1/me/recommendations"));
const chatKey = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
const chatMessage = z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(400_000) });
handle("chat:list", z.object({ key: chatKey }), async ({ key }) => listConversations(key));
handle("chat:get", z.object({ key: chatKey, id: z.string().uuid() }), async ({ key, id }) => getConversation(key, id));
handle(
  "chat:save",
  z.object({ key: chatKey, conversation: z.object({ id: z.string().uuid(), title: z.string().max(200), createdAt: z.string().max(40), updatedAt: z.string().max(40), messages: z.array(chatMessage).max(2000) }) }),
  async ({ key, conversation }) => (store.load().saveChats === false ? { ok: false } : saveConversation(key, conversation)),
);
handle("chat:delete", z.object({ key: chatKey, id: z.string().uuid() }), async ({ key, id }) => deleteConversation(key, id));
handle("chat:clear", none, async () => clearConversations());
handle("app:online", none, async () => {
  const res = await fetch(`${store.getServer()}/api/v1/health`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
  return { online: Boolean(res?.ok) };
});
handle("catalog:product", z.object({ slug: z.string().max(120) }), async ({ slug }) => api().request("GET", `/api/v1/products/${encodeURIComponent(slug)}`, undefined, { auth: false }));

handle("orders:create", z.object({ planId: z.string().max(40), free: z.boolean(), renewSubscriptionId: z.string().max(40).optional(), discountCode: z.string().trim().max(40).optional() }), async ({ planId, free, renewSubscriptionId, discountCode }) => {
  const r = await api().post<{ order: { id: string; status: string }; pay?: { browserUrl: string; solanaPayUrl: string; mobileReachable: boolean } }>("/api/v1/orders", { planId, provider: free ? "FREE" : "SOLANA", ...(renewSubscriptionId ? { renewSubscriptionId } : {}), ...(discountCode ? { discountCode } : {}) });
  const qr = r.pay ? await QRCode.toDataURL(r.pay.solanaPayUrl, { margin: 1, width: 360, color: { dark: "#0a0a0a", light: "#ffffff" } }) : null;
  return { ...r, qr };
});
handle("orders:status", z.object({ id: z.string().max(40) }), async ({ id }) => api().get(`/api/v1/orders/${id}`));

handle("library:list", none, async () => {
  try {
    return await syncLibrary();
  } catch (e) {
    if (e instanceof ApiError && e.code === "network") return offlineLibrary();
    throw e;
  }
});
handle("library:install", z.object({ packageId: z.string().max(40) }), async ({ packageId }) => {
  const p = store.packages()[packageId];
  if (!p) throw new Error("not_in_library");
  const manifest = verifiedManifest(p.manifest, p.signature);
  const wanted = await wantedFiles(manifest, packageId);
  void install(packageId, manifest, { server: store.getServer(), apiKey: store.getApiKey()! }, wanted).then(() => send("library:changed", {}));
  return { ok: true };
});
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

const runSessions = new Map<string, { packageId: string | null; runtime: "LLAMA_CPP" | "WEB" }>();

handle("run:start", z.object({ packageId: z.string().max(40) }), async ({ packageId }) => {
  const p = store.packages()[packageId];
  if (!p?.installed) throw new Error("not_installed");
  const manifest = verifiedManifest(p.manifest, p.signature);
  const sessionId = randomUUID();
  send("run:status", { sessionId, packageId, phase: "licence" });
  const { key, licence } = await contentKeyFor(packageId);
  send("run:status", { sessionId, packageId, phase: "decrypt", done: 0, total: 1 });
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
    return answer.json !== undefined ? { type: "json", data: answer.json, text: answer.text, stats: answer.stats } : { type: "text", text: answer.text, stats: answer.stats };
  }
  return runWeb(sessionId, input ?? text ?? "");
});
handle("run:history", z.object({ sessionId: z.string().uuid(), messages: z.array(chatMessage).max(2000) }), async ({ sessionId, messages }) => {
  const s = runSessions.get(sessionId);
  if (!s) throw new Error("session_closed");
  if (s.runtime !== "LLAMA_CPP") return { ok: true };
  return restoreLlama(sessionId, messages);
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

const pickedFiles = new Set<string>();
const allowedModel = (abs: string) => pickedFiles.has(abs) || listPersonal().some((m) => path.resolve(m.path) === abs);
const pickedFolders = new Set<string>();
const droppedPaths = new Set<string>();
const testAdd = !app.isPackaged && process.env.AIMARKET_TEST_ADD ? process.env.AIMARKET_TEST_ADD.split(";").filter(Boolean) : null;
const register = (s: Source) => {
  if (s.kind === "gguf") {
    for (const f of s.files) pickedFiles.add(path.resolve(f.path));
    if (s.folder) pickedFolders.add(path.resolve(s.folder));
  } else if (s.kind === "project" || s.kind === "web") pickedFolders.add(path.resolve(s.folder));
  return s;
};

handle("add:pick", z.object({ folder: z.boolean() }), async ({ folder }) => {
  let picked: string[];
  if (testAdd) picked = testAdd.shift()?.split("|") ?? [];
  else {
    const r = folder
      ? await dialog.showOpenDialog(win!, { title: store.tr("Choisir un dossier", "Choose a folder"), properties: ["openDirectory"] })
      : await dialog.showOpenDialog(win!, {
          title: store.tr("Choisir un fichier", "Choose a file"),
          properties: ["openFile", "multiSelections"],
          filters: [
            { name: store.tr("Modèles, archives et projets", "Models, archives and projects"), extensions: ["gguf", "zip", "json", "js", "mjs", "safetensors", "bin", "pt", "pth", "onnx"] },
            { name: store.tr("Tous les fichiers", "All files"), extensions: ["*"] },
          ],
        });
    if (r.canceled) return null;
    picked = r.filePaths;
  }
  if (!picked.length) return null;
  return register(await detectPaths(picked.slice(0, 8).map((p) => path.resolve(p))));
});
handle("add:detect", z.object({ paths: z.array(z.string().max(1000)).min(1).max(8) }), async ({ paths }) => {
  const abs = paths.map((p) => path.resolve(p));
  if (abs.some((p) => !droppedPaths.has(p))) throw new Error("path_not_picked");
  return register(await detectPaths(abs));
});
handle("add:hfList", z.object({ url: z.string().max(2000) }), async ({ url }) => {
  const listing = await hfFiles(url);
  if (!listing.files.some((f) => f.kind === "model")) return { ...listing, plan: await planForRepo(listing.repo) };
  return listing;
});
handle("add:prepare", z.object({ id: z.string().uuid() }), async ({ id }) => register(await prepare(id, (p) => send("prepare:progress", p))));
handle("add:cancelPrepare", z.object({ id: z.string().uuid() }), async ({ id }) => (cancelPrepare(id), { ok: true }));
handle(
  "add:hfDownload",
  z.object({ repo: z.string().regex(/^[\w.-]{1,96}\/[\w.-]{1,96}$/), revision: z.string().regex(/^[\w.-]{1,96}$/), file: z.string().max(500).regex(/\.gguf$/i), sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable() }),
  async ({ repo, revision, file, sha256 }) => {
    if (file.split("/").some((p) => p === ".." || p === "")) throw new Error("hf_url_invalid");
    return downloadPersonal(hfResolveUrl(repo, revision, file), sha256 ?? undefined, (p) => send("personal:progress", p));
  },
);

handle("studio:products", none, async () => api().get("/api/v1/studio/products"));
handle("studio:pickFile", none, async () => {
  const r = await dialog.showOpenDialog(win!, { title: "Modèle GGUF", properties: ["openFile"], filters: [{ name: "Modèles GGUF", extensions: ["gguf"] }] });
  const file = r.canceled ? null : r.filePaths[0] ?? null;
  if (file) pickedFiles.add(path.resolve(file));
  return file;
});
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

handle("app:checkUpdate", none, async () => checkForUpdate());
handle("app:installUpdate", none, async () => installUpdate());
handle("app:copy", z.object({ text: z.string().max(2_000_000) }), async ({ text }) => (clipboard.writeText(text), { ok: true }));
handle("app:recent", none, async () => store.load().recent ?? []);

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
    if (!pickedFiles.has(abs)) throw new Error("path_not_picked");
    added.push(await addPersonalFile(abs));
  }
  return added;
});
handle("personal:addUrl", z.object({ url: z.string().url().max(2000), sha256: z.string().regex(/^[0-9a-fA-F]{64}$/).optional() }), async ({ url, sha256 }) => downloadPersonal(url, sha256, (p) => send("personal:progress", p)));

handle("app:wipe", z.object({ confirm: z.literal(true) }), async () => {
  await closeAllSessions();
  const deviceId = store.getDevice()?.id;
  if (deviceId) await api().request("DELETE", `/api/v1/devices/${deviceId}`).catch(() => null);
  await api().post("/api/v1/me/api-key/revoke").catch(() => null);
  for (const id of Object.keys(store.packages())) await rm(path.join(store.modelsDir(), id), { recursive: true, force: true });
  await wipePersonal();
  await clearConversations();
  await wipeImports();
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
  const config = { contextSize: contextSize ?? 4096, temperature: 0.7, ...(m.generation ?? {}), userAdjustable: ["temperature", "topP", "topK", "minP", "repeatPenalty", "maxTokens", "seed", "systemPrompt"] as const };
  const info = await openLlama(sessionId, m.path, { ...config, userAdjustable: [...config.userAdjustable] });
  runSessions.set(sessionId, { packageId: null, runtime: "LLAMA_CPP" });
  pickedFiles.add(path.resolve(m.path));
  store.touchRecent(`personal:${id}`, m.name);
  return { sessionId, runtime: "LLAMA_CPP", io: { input: "messages", output: "text" }, info, ui: runUi({ ...config, userAdjustable: [...config.userAdjustable] }) };
});

handle("studio:pickProject", z.object({ folder: z.string().max(1000).optional() }), async ({ folder: dropped }) => {
  let folder: string | null;
  if (dropped) {
    if (!pickedFolders.has(path.resolve(dropped))) throw new Error("path_not_picked");
    folder = dropped;
  } else {
    const preset = testPick("folder");
    const r = preset ? { canceled: false, filePaths: preset } : await dialog.showOpenDialog(win!, { title: store.tr("Dossier du projet (aimarket.json)", "Project folder (aimarket.json)"), properties: ["openDirectory"] });
    folder = r.canceled ? null : r.filePaths[0] ?? null;
  }
  if (!folder) return null;
  const abs = path.resolve(folder);
  const m = await loadManifest(abs);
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

const track = z.enum(["CREATOR", "AMBASSADOR"]);
const referralCode = z.object({ code: z.string().trim().max(32) });
handle("program:get", none, async () => api().get("/api/v1/program"));
handle(
  "program:apply",
  z.object({
    track,
    links: z.array(z.string().trim().max(300)).max(3),
    audience: z.number().int().min(0).max(1_000_000_000).nullable(),
    languages: z.array(z.string().max(10)).max(8),
    message: z.string().max(1500),
    contact: z.string().max(120),
    acceptTerms: z.boolean(),
  }),
  async (p) => api().post("/api/v1/program/apply", p),
);
handle("program:withdraw", z.object({ track }), async (p) => api().post("/api/v1/program/withdraw", p));
handle("program:code", referralCode, async (p) => api().post("/api/v1/program/code", p));
handle("program:redeem", referralCode, async (p) => api().post("/api/v1/program/redeem", p));
const firstDetail = (v: unknown): string | null => {
  if (typeof v === "string") return v;
  if (v && typeof v === "object") for (const x of Object.values(v)) {
    const s = firstDetail(x);
    if (s) return s;
  }
  return null;
};
handle("codes:list", none, async () => api().get("/api/v1/studio/discounts"));
handle(
  "codes:save",
  z.object({
    id: z.string().max(40).optional(),
    code: z.string().trim().max(30),
    productId: z.string().max(40).nullable(),
    percent: z.number().min(1).max(100).nullable(),
    amountOff: z.string().max(20).nullable(),
    currency: z.enum(["USDC", "SOL"]).nullable(),
    maxRedemptions: z.number().int().min(1).max(1_000_000).nullable(),
    startsAt: z.string().max(40).nullable(),
    endsAt: z.string().max(40).nullable(),
    autoApply: z.boolean(),
    active: z.boolean(),
  }),
  async ({ id, ...body }) => {
    try {
      return await (id ? api().request("PATCH", `/api/v1/studio/discounts/${encodeURIComponent(id)}`, body) : api().post("/api/v1/studio/discounts", body));
    } catch (e) {
      const detail = e instanceof ApiError && e.code === "validation" ? firstDetail(e.details) : null;
      if (detail) throw new ApiError(detail, 422);
      throw e;
    }
  },
);
handle("devices:list", none, async () => api().get("/api/v1/devices"));
handle("devices:revoke", z.object({ id: z.string().max(40) }), async ({ id }) => api().request("DELETE", `/api/v1/devices/${id}`));

function toClientError(e: unknown) {
  if (e instanceof ApiError) return { code: e.code, message: describeError(e) };
  if (e instanceof z.ZodError) return { code: "invalid_request", message: "Requête invalide" };
  const code = e instanceof Error ? e.message : String(e);
  return { code, message: code };
}

ipcMain.handle("invoke", async (event, channel: unknown, payload: unknown) => {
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

ipcMain.handle("dropped", async (event, paths: unknown) => {
  if (!win || event.sender.id !== win.webContents.id || event.senderFrame !== win.webContents.mainFrame) return [];
  if (!Array.isArray(paths)) return [];
  const out = [];
  for (const raw of paths.slice(0, 20)) {
    if (typeof raw !== "string" || !raw) continue;
    const abs = path.resolve(raw);
    const info = await stat(abs).catch(() => null);
    if (!info) continue;
    droppedPaths.add(abs);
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
