import { app, Menu, session, shell } from "electron";

export function isLoopback(url: string | URL): boolean {
  try {
    const h = (typeof url === "string" ? new URL(url) : url).hostname.replace(/^\[|\]$/g, "");
    return h === "localhost" || h === "127.0.0.1" || h === "::1";
  } catch {
    return false;
  }
}

export function assertSecureUrl(url: string) {
  const u = new URL(url);
  if (u.protocol === "https:") return;
  if (u.protocol === "http:" && isLoopback(u)) return;
  throw new Error("insecure_server");
}

export function hardenProcess() {
  app.enableSandbox();
  const debug = ["remote-debugging-port", "remote-debugging-pipe", "inspect", "inspect-brk", "js-flags"].some((s) => app.commandLine.hasSwitch(s));
  if (app.isPackaged && debug && process.env.AIMARKET_ALLOW_DEBUG !== "1") {
    app.exit(1);
  }
}

export function hardenSessions(serverOrigin: () => string) {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.setDisplayMediaRequestHandler((_req, callback) => callback({}));
  ses.on("will-download", (e) => e.preventDefault());

  app.on("web-contents-created", (_e, contents) => {
    contents.on("will-attach-webview", (ev) => ev.preventDefault());
    contents.on("will-navigate", (ev, url) => {
      if (!url.startsWith("app://bundle/")) ev.preventDefault();
    });
    contents.on("will-redirect", (ev, url) => {
      if (!url.startsWith("app://bundle/") && !url.startsWith("aimpkg://")) ev.preventDefault();
    });
    contents.setWindowOpenHandler(({ url }) => {
      try {
        if (new URL(url).origin === new URL(serverOrigin()).origin && process.env.AIMARKET_NO_EXTERNAL !== "1") void shell.openExternal(url);
      } catch {
      }
      return { action: "deny" };
    });
  });

  if (app.isPackaged) Menu.setApplicationMenu(null);
}

export function rendererCsp(serverUrl: string): string {
  let server = "";
  try {
    server = new URL(serverUrl).origin;
  } catch {
    server = "";
  }
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: https: ${server}`.trim(),
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "worker-src 'none'",
  ].join("; ");
}

export function isOpenableUrl(url: string, serverUrl: string): boolean {
  try {
    const u = new URL(url);
    if (u.origin === new URL(serverUrl).origin) return true;
    const allowed = ["explorer.solana.com", "huggingface.co", "phantom.com", "phantom.app", "solflare.com"];
    return u.protocol === "https:" && allowed.includes(u.hostname);
  } catch {
    return false;
  }
}
