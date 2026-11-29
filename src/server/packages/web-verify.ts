import { spawn, type ChildProcess } from "node:child_process";
import { createReadStream, existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import type { AddressInfo } from "node:net";
import { sanitizeWebOutput, webHostHtml, webSandboxCsp } from "@/lib/packages/web-output";
import type { CheckResult } from "./checks";

/**
 * Test dynamique d'une IA « web » (code JS/WASM) avant sa publication : le paquet déchiffré est
 * exécuté dans un Chromium sans interface, avec la même page hôte et la même politique de contenu
 * que l'app de bureau. Le réseau est coupé (interception de chaque requête, proxy inexistant, WebRTC
 * sans UDP direct) et chaque tentative de connexion est relevée : une seule suffit à refuser le paquet.
 * L'IA reçoit une entrée d'exemple du type déclaré ; sa réponse doit être du type de sortie déclaré.
 */

export interface WebVerifyRequest {
  dir: string;
  entry: string;
  input: "text" | "messages" | "image" | "audio";
  output: "text" | "image" | "audio" | "json";
  gpu?: boolean;
  timeoutMs?: number;
}
export type WebVerifier = (req: WebVerifyRequest) => Promise<CheckResult[]>;

const MIME: Record<string, string> = { ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".json": "application/json", ".html": "text/html", ".png": "image/png", ".jpg": "image/jpeg", ".txt": "text/plain" };

/** Chromium utilisé pour le test : CHROME_PATH, sinon Chrome, Edge ou Chromium aux emplacements habituels. */
export function findBrowser(): string | null {
  const candidates = [
    process.env.CHROME_PATH,
    process.platform === "win32" && path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
    process.platform === "win32" && path.join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
    process.platform === "win32" && path.join(process.env.LOCALAPPDATA ?? "", "Google", "Chrome", "Application", "chrome.exe"),
    process.platform === "win32" && path.join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
    process.platform === "win32" && path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
    process.platform === "darwin" && "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable",
  ];
  for (const c of candidates) if (c && existsSync(c)) return c;
  return null;
}

/* ─── Entrées d'exemple ────────────────────────────────────────────── */

function crc32(buf: Buffer) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

/** Image PNG 32×32 (dégradé), construite sans dépendance. */
export function samplePng(): string {
  const w = 32;
  const h = 32;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) raw.set([x * 8, y * 8, 128], y * (w * 3 + 1) + 1 + x * 3);
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** Son WAV d'une seconde (440 Hz, 16 kHz, mono). */
export function sampleWav(): string {
  const rate = 16_000;
  const n = rate;
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000), i * 2);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0, "ascii");
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8, "ascii");
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36, "ascii");
  head.writeUInt32LE(data.length, 40);
  return `data:audio/wav;base64,${Buffer.concat([head, data]).toString("base64")}`;
}

/** Même forme que ce qu'envoie l'app de bureau pour chaque type d'entrée. */
export function sampleInput(kind: WebVerifyRequest["input"]): unknown {
  const text = "Bonjour, ceci est un test automatique de la plateforme.";
  if (kind === "messages") return [{ role: "user", content: text }];
  if (kind === "image") return samplePng();
  if (kind === "audio") return sampleWav();
  return text;
}

/* ─── Client CDP minimal ───────────────────────────────────────────── */

interface CdpMessage { id?: number; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: { message: string }; sessionId?: string }

class Cdp {
  private seq = 0;
  private pending = new Map<number, { resolve: (r: Record<string, unknown>) => void; reject: (e: Error) => void }>();
  private listeners: ((m: CdpMessage) => void)[] = [];
  constructor(private ws: WebSocket) {
    ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data)) as CdpMessage;
      if (m.id !== undefined) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) p?.reject(new Error(m.error.message));
        else p?.resolve(m.result ?? {});
      } else for (const l of this.listeners) l(m);
    });
    ws.addEventListener("close", () => {
      for (const p of this.pending.values()) p.reject(new Error("cdp_closed"));
      this.pending.clear();
    });
  }
  static async connect(url: string) {
    const ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener("error", () => reject(new Error("cdp_connect_failed")), { once: true });
    });
    return new Cdp(ws);
  }
  send(method: string, params: Record<string, unknown> = {}, sessionId?: string) {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise<Record<string, unknown>>((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  on(fn: (m: CdpMessage) => void) {
    this.listeners.push(fn);
  }
  close() {
    try {
      this.ws.close();
    } catch {
      /* déjà fermé */
    }
  }
}

/** Pont injecté avant le code de l'IA : même API que le preload du bureau, plus le relevé des API réseau. */
const SHIM = `(() => {
  const send = (m) => { try { globalThis.__aimHost(JSON.stringify(m)); } catch {} };
  let handler = null;
  Object.defineProperty(window, "__aimDeliver", { value: (req) => handler && handler(req) });
  Object.defineProperty(window, "aimarketHost", { value: Object.freeze({
    onRequest(cb) { handler = cb; },
    reply(id, result) { let r; try { r = JSON.parse(JSON.stringify(result)); } catch { r = { ok: false, error: "réponse non sérialisable" }; } send({ t: "reply", id, result: r }); },
    progress(p) { send({ t: "progress", message: String(p && p.message || "").slice(0, 200) }); },
    ready(r) { send({ t: "ready", ok: !!(r && r.ok), error: r && r.error ? String(r.error).slice(0, 300) : null }); },
  }) });
  document.addEventListener("securitypolicyviolation", (e) => send({ t: "csp", uri: String(e.blockedURI || ""), directive: String(e.violatedDirective || "") }));
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel"]) {
    if (name in window) Object.defineProperty(window, name, { value: function () { send({ t: "api", api: name }); throw new Error("bloqué"); } });
  }
  const beacon = navigator.sendBeacon;
  if (beacon) navigator.sendBeacon = function (url) { send({ t: "api", api: "sendBeacon", url: String(url).slice(0, 200) }); return false; };
})();`;

/* ─── Test ─────────────────────────────────────────────────────────── */

export const runWebVerifier: WebVerifier = async (req) => {
  const browser = findBrowser();
  if (!browser) return [{ name: "sandbox:run", status: "skipped", detail: "Configuration requise : aucun navigateur Chromium sur le serveur (CHROME_PATH)", hold: true }];
  const timeoutMs = req.timeoutMs ?? 5 * 60_000;
  const results: CheckResult[] = [];
  const found = new Set<string>();
  const attempts = { add: (u: string) => found.add(u.replace(/\.+$/, "")), get size() { return found.size; } };
  const notes: string[] = [];

  // Fichiers du paquet servis en local (127.0.0.1, port aléatoire), lecture seule, dans le dossier uniquement.
  const server = http.createServer(async (rq, rs) => {
    const url = new URL(rq.url ?? "/", "http://x");
    const csp = webSandboxCsp("'self'");
    if (url.pathname === "/__host.html") {
      rs.writeHead(200, { "content-type": "text/html", "content-security-policy": csp });
      return rs.end(webHostHtml(req.entry));
    }
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const file = path.join(req.dir, ...rel.split("/"));
    if (!file.startsWith(req.dir + path.sep) || !(await stat(file).catch(() => null))?.isFile()) {
      rs.writeHead(404);
      return rs.end();
    }
    rs.writeHead(200, { "content-type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream", "content-security-policy": csp });
    createReadStream(file).pipe(rs);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const profile = await mkdtemp(path.join(os.tmpdir(), "aim-sandbox-"));
  let child: ChildProcess | null = null;
  let cdp: Cdp | null = null;
  try {
    child = spawn(browser, [
      "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
      "--disable-extensions", "--disable-background-networking", "--disable-sync", "--disable-component-update", "--disable-default-apps",
      "--disable-features=Translate,OptimizationHints,MediaRouter,AutofillServerCommunication", "--mute-audio", "--dns-prefetch-disable",
      "--proxy-server=socks5://127.0.0.1:9", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--metrics-recording-only",
      ...(req.gpu ? ["--enable-unsafe-webgpu"] : []), "about:blank",
    ], { stdio: "ignore", windowsHide: true });
    // Port de débogage écrit par le navigateur dans son profil.
    let ws = "";
    for (let i = 0; i < 100 && !ws; i++) {
      const txt = await readFile(path.join(profile, "DevToolsActivePort"), "utf8").catch(() => "");
      const [port, p] = txt.split(/\r?\n/);
      if (port && p) ws = `ws://127.0.0.1:${port}${p}`;
      else await new Promise((r) => setTimeout(r, 200));
    }
    if (!ws) return [{ name: "sandbox:run", status: "skipped", detail: "Configuration requise : le navigateur du serveur n'a pas démarré", hold: true }];
    cdp = await Cdp.connect(ws);
    const { targetId } = (await cdp.send("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    const { sessionId } = (await cdp.send("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string };
    const c = cdp;
    const s = (m: string, p: Record<string, unknown> = {}) => c.send(m, p, sessionId);

    let readyResolve!: (r: { ok: boolean; error: string | null }) => void;
    const ready = new Promise<{ ok: boolean; error: string | null }>((r) => (readyResolve = r));
    let replyResolve!: (r: { ok: boolean; output?: unknown; error?: string }) => void;
    const reply = new Promise<{ ok: boolean; output?: unknown; error?: string }>((r) => (replyResolve = r));

    // Page et workers qu'elle crée : chaque session intercepte ses propres requêtes.
    const sessions = new Set([sessionId]);
    c.on((m) => {
      if (process.env.AIM_CDP_DEBUG) console.error("CDP", m.sessionId?.slice(0, 6), m.method, JSON.stringify(m.params ?? {}).slice(0, 300));
      if (!m.sessionId || !sessions.has(m.sessionId)) return;
      const from = m.sessionId;
      const p = m.params ?? {};
      if (m.method === "Target.attachedToTarget") {
        const sub = String(p.sessionId);
        sessions.add(sub);
        void (async () => {
          await c.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] }, sub).catch(() => undefined);
          await c.send("Network.enable", {}, sub).catch(() => undefined);
          await c.send("Log.enable", {}, sub).catch(() => undefined);
          await c.send("Runtime.runIfWaitingForDebugger", {}, sub).catch(() => undefined);
        })();
      } else if (m.method === "Fetch.requestPaused") {
        const url = String((p.request as { url?: string })?.url ?? "");
        if (url.startsWith(`${origin}/`)) void c.send("Fetch.continueRequest", { requestId: p.requestId }, from).catch(() => undefined);
        else {
          attempts.add(url.slice(0, 200));
          void c.send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }, from).catch(() => undefined);
        }
      } else if (m.method === "Log.entryAdded") {
        // Requêtes refusées par la politique de contenu (y compris dans les workers) : tentatives aussi.
        const text = String((p.entry as { text?: string })?.text ?? "");
        if (/Content Security Policy|Refused to/i.test(text)) {
          for (const u of text.match(/(?:https?|wss?|ftp):\/\/[^\s'"]+/gi) ?? []) {
            const url = u.replace(/\.+$/, "");
            if (!url.startsWith(origin)) attempts.add(url.slice(0, 200));
          }
        }
      } else if (m.method === "Network.webSocketCreated") {
        attempts.add(`WebSocket ${String(p.url ?? "").slice(0, 200)}`);
      } else if (m.method === "Runtime.bindingCalled" && p.name === "__aimHost") {
        let msg: { t: string; [k: string]: unknown };
        try {
          msg = JSON.parse(String(p.payload));
        } catch {
          return;
        }
        if (msg.t === "ready") readyResolve({ ok: Boolean(msg.ok), error: (msg.error as string) ?? null });
        else if (msg.t === "reply") replyResolve((msg.result as { ok: boolean; output?: unknown; error?: string }) ?? { ok: false });
        else if (msg.t === "api") attempts.add(`${String(msg.api)}${msg.url ? ` ${String(msg.url)}` : ""}`);
        else if (msg.t === "csp") {
          const uri = String(msg.uri);
          if (/^(https?|wss?|ftp):/i.test(uri) && !uri.startsWith(origin)) attempts.add(uri.slice(0, 200));
          else if (uri === "eval" || uri === "inline") notes.push(`code dynamique bloqué (${uri}) : refusé aussi dans l'app`);
        }
      } else if (m.method === "Runtime.exceptionThrown") {
        const d = (p.exceptionDetails as { exception?: { description?: string }; text?: string }) ?? {};
        notes.push(`exception : ${String(d.exception?.description ?? d.text ?? "").split("\n")[0]!.slice(0, 200)}`);
      }
    });

    await s("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
    await s("Network.enable");
    await s("Runtime.enable");
    await s("Page.enable");
    await s("Log.enable");
    await s("Runtime.addBinding", { name: "__aimHost" });
    await s("Page.addScriptToEvaluateOnNewDocument", { source: SHIM });
    await s("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    await s("Page.navigate", { url: `${origin}/__host.html` });

    const timeout = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<"timeout">((r) => setTimeout(() => r("timeout"), ms))]);
    const loaded = await timeout(ready, timeoutMs);
    if (loaded === "timeout") results.push({ name: "sandbox:load", status: "failed", detail: `l'IA ne signale pas qu'elle est prête après ${Math.round(timeoutMs / 1000)} s` });
    else if (!loaded.ok) results.push({ name: "sandbox:load", status: "failed", detail: `chargement en échec dans le bac à sable : ${loaded.error ?? "erreur inconnue"}` });
    else {
      results.push({ name: "sandbox:load", status: "ok", detail: "module chargé dans le bac à sable (sans réseau)" });
      await s("Runtime.evaluate", { expression: `window.__aimDeliver(${JSON.stringify({ id: "verify-1", input: sampleInput(req.input) })})` });
      const r = await timeout(reply, Math.min(timeoutMs, 3 * 60_000));
      if (r === "timeout") results.push({ name: "sandbox:run", status: "failed", detail: "aucune réponse à l'entrée d'exemple dans le délai (3 min)" });
      else if (!r.ok) results.push({ name: "sandbox:run", status: "failed", detail: `erreur à l'exécution : ${String(r.error ?? "inconnue").slice(0, 300)}` });
      else {
        const clean = sanitizeWebOutput(r.output);
        if (!clean) results.push({ name: "sandbox:run", status: "failed", detail: "réponse dans un format non reconnu par l'app (type, data: ou taille)" });
        else if (clean.type !== req.output) results.push({ name: "sandbox:run", status: "failed", detail: `réponse de type « ${clean.type} » au lieu de « ${req.output} » (déclaré)` });
        else results.push({ name: "sandbox:run", status: "ok", detail: `réponse « ${clean.type} » valide à une entrée « ${req.input} » d'exemple` });
      }
    }
    // Tentatives différées (minuterie, balise envoyée après la réponse).
    await new Promise((r) => setTimeout(r, 1500));
  } catch (e) {
    results.push({ name: "sandbox:run", status: "skipped", detail: `Configuration requise : test du bac à sable impossible (${e instanceof Error ? e.message : String(e)})`, hold: true });
  } finally {
    await cdp?.send("Browser.close").catch(() => undefined);
    cdp?.close();
    await new Promise((r) => setTimeout(r, 300));
    child?.kill();
    server.close();
    for (let i = 0; i < 10; i++) {
      try {
        await rm(profile, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 300)); // fichiers encore verrouillés par le navigateur (Windows)
      }
    }
  }
  results.push(
    attempts.size
      ? { name: "sandbox:network", status: "failed", detail: `tentatives de connexion bloquées (une IA locale ne doit rien envoyer) : ${[...found].slice(0, 5).join(", ")}${attempts.size > 5 ? ` et ${attempts.size - 5} autre(s)` : ""}` }
      : { name: "sandbox:network", status: "ok", detail: "aucune tentative de connexion pendant le chargement et l'exécution" },
  );
  if (notes.length) results.push({ name: "sandbox:console", status: "warning", detail: notes.slice(0, 3).join(" ; ") });
  return results;
};
