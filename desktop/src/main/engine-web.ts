import { BrowserWindow, ipcMain, session as electronSession } from "electron";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { RunOutput } from "../shared/ipc";
import { sanitizeWebOutput, webHostHtml, webSandboxCsp } from "../../../src/lib/packages/web-output";

/**
 * IA « web » : le code JS/WASM du développeur s'exécute dans une fenêtre invisible au bac à sable
 * de Chromium : aucun accès aux fichiers ni au système, réseau entièrement bloqué, aucune permission
 * (caméra, micro…). Il ne voit que les fichiers de son paquet (lecture seule, protocole aimpkg://)
 * et communique uniquement par messages. Les poids peuvent utiliser WebGPU si le paquet le demande.
 */

const HOST_HTML = webHostHtml;
const CSP = webSandboxCsp("aimpkg:");

interface Sandbox {
  win: BrowserWindow;
  pending: Map<string, { resolve: (o: RunOutput) => void; reject: (e: Error) => void }>;
}
const sandboxes = new Map<string, Sandbox>();
const byContents = new Map<number, Sandbox>();
let seq = 0;

const MIME: Record<string, string> = { ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".json": "application/json", ".html": "text/html", ".png": "image/png", ".jpg": "image/jpeg", ".onnx": "application/octet-stream", ".bin": "application/octet-stream" };

const sanitizeOutput = (out: RunOutput): RunOutput | null => sanitizeWebOutput(out);

const RUN_TIMEOUT_MS = 5 * 60_000;

let ipcReady = false;
function ensureIpc() {
  if (ipcReady) return;
  ipcReady = true;
  ipcMain.on("sandbox:reply", (e, msg: { id: string; result: { ok: boolean; output?: RunOutput; error?: string } }) => {
    const sb = byContents.get(e.sender.id);
    const p = sb?.pending.get(msg?.id);
    if (!sb || !p) return;
    sb.pending.delete(msg.id);
    const out = msg.result?.output;
    if (!msg.result?.ok || !out) return p.reject(new Error(String(msg.result?.error ?? "invalid_output").slice(0, 300)));
    const clean = sanitizeOutput(out);
    if (!clean) return p.reject(new Error("invalid_output"));
    p.resolve(clean);
  });
}

export async function openWeb(sessionId: string, packageId: string, dir: string, config: { entry?: string; gpu?: boolean }, preloadPath: string, onStatus: (s: string) => void): Promise<void> {
  ensureIpc();
  const entry = config.entry ?? "index.js";
  const ses = electronSession.fromPartition(`aimpkg-${sessionId}`, { cache: false });
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.on("will-download", (e) => e.preventDefault());
  // Ceinture et bretelles : en plus du blocage des requêtes, tout le trafic passe par un proxy inexistant.
  await ses.setProxy({ proxyRules: "socks5://127.0.0.1:9", proxyBypassRules: "" });
  // Réseau bloqué : seules les ressources du paquet sont servies.
  ses.webRequest.onBeforeRequest((details, cb) => cb({ cancel: !/^(aimpkg:|data:|blob:|devtools:)/.test(details.url) }));
  ses.protocol.handle("aimpkg", async (req) => {
    const url = new URL(req.url);
    if (url.hostname !== packageId) return new Response("", { status: 404 });
    if (url.pathname === "/__host.html") return new Response(HOST_HTML(entry), { headers: { "content-type": "text/html", "content-security-policy": CSP } });
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const file = path.join(dir, ...rel.split("/"));
    if (!file.startsWith(dir + path.sep)) return new Response("", { status: 403 });
    try {
      const body = await readFile(file);
      return new Response(new Uint8Array(body), { headers: { "content-type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream", "content-security-policy": CSP } });
    } catch {
      return new Response("", { status: 404 });
    }
  });

  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, preload: preloadPath, devTools: false,
      webgl: Boolean(config.gpu), spellcheck: false, webviewTag: false, navigateOnDragDrop: false, disableDialogs: true, safeDialogs: true,
    },
  });
  // WebRTC : aucune connexion directe (UDP) possible, donc aucune fuite par ce canal.
  win.webContents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  const sb: Sandbox = { win, pending: new Map() };
  sandboxes.set(sessionId, sb);
  byContents.set(win.webContents.id, sb);

  const ready = new Promise<void>((resolve, reject) => {
    const onReady = (e: Electron.IpcMainEvent, r: { ok: boolean; error?: string }) => {
      if (e.sender.id !== win.webContents.id) return;
      ipcMain.off("sandbox:ready", onReady);
      if (r?.ok) resolve();
      else reject(new Error(r?.error || "load_failed"));
    };
    ipcMain.on("sandbox:ready", onReady);
    ipcMain.on("sandbox:progress", (e, p: { value?: number; message?: string }) => {
      if (e.sender.id === win.webContents.id && typeof p?.message === "string") onStatus(p.message.slice(0, 200));
    });
  });
  await win.loadURL(`aimpkg://${packageId}/__host.html`);
  await Promise.race([ready, new Promise((_, reject) => setTimeout(() => reject(new Error("load_timeout")), 5 * 60_000))]);
}

export function runWeb(sessionId: string, input: unknown): Promise<RunOutput> {
  const sb = sandboxes.get(sessionId);
  if (!sb) return Promise.reject(new Error("session_closed"));
  const id = `r${++seq}`;
  return new Promise((resolve, reject) => {
    // Une IA qui ne répond pas est arrêtée (boucle infinie, code bloqué).
    const timer = setTimeout(() => {
      sb.pending.delete(id);
      reject(new Error("run_timeout"));
      closeWeb(sessionId);
    }, RUN_TIMEOUT_MS);
    sb.pending.set(id, {
      resolve: (o) => (clearTimeout(timer), resolve(o)),
      reject: (e) => (clearTimeout(timer), reject(e)),
    });
    sb.win.webContents.send("sandbox:run", { id, input });
  });
}

export function closeWeb(sessionId: string) {
  const sb = sandboxes.get(sessionId);
  if (!sb) return;
  sandboxes.delete(sessionId);
  byContents.delete(sb.win.webContents.id);
  for (const p of sb.pending.values()) p.reject(new Error("session_closed"));
  if (!sb.win.isDestroyed()) sb.win.destroy();
}

export function closeAllWeb() {
  for (const id of [...sandboxes.keys()]) closeWeb(id);
}
