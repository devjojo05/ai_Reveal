import { app, Menu, session, shell } from "electron";

/**
 * Durcissement de l'app de bureau (en plus des « fusibles » Electron posés à l'empaquetage :
 * pas de mode Node, pas d'inspecteur, pas de NODE_OPTIONS, intégrité de l'archive vérifiée).
 */

/** Adresse locale (développement) : seul cas où le serveur peut être en http. */
export function isLoopback(url: string | URL): boolean {
  try {
    const h = (typeof url === "string" ? new URL(url) : url).hostname.replace(/^\[|\]$/g, "");
    return h === "localhost" || h === "127.0.0.1" || h === "::1";
  } catch {
    return false;
  }
}

/** Serveur en https obligatoire : sinon la clé API et les licences circuleraient en clair. */
export function assertSecureUrl(url: string) {
  const u = new URL(url);
  if (u.protocol === "https:") return;
  if (u.protocol === "http:" && isLoopback(u)) return;
  throw new Error("insecure_server");
}

/**
 * Avant le démarrage : bac à sable imposé à tous les rendus, et refus des options de débogage
 * à distance dans l'app installée (sauf tests automatisés explicites).
 */
export function hardenProcess() {
  app.enableSandbox();
  const debug = ["remote-debugging-port", "remote-debugging-pipe", "inspect", "inspect-brk", "js-flags"].some((s) => app.commandLine.hasSwitch(s));
  if (app.isPackaged && debug && process.env.AIMARKET_ALLOW_DEBUG !== "1") {
    app.exit(1);
  }
}

/** Après le démarrage : aucune permission, aucune navigation, aucune fenêtre ni vue imbriquée. */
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
      // Seules les pages du serveur (signature, paiement) s'ouvrent, et dans le navigateur.
      try {
        if (new URL(url).origin === new URL(serverOrigin()).origin && process.env.AIMARKET_NO_EXTERNAL !== "1") void shell.openExternal(url);
      } catch {
        /* adresse invalide : ignorée */
      }
      return { action: "deny" };
    });
  });

  // App installée : pas de menu (donc pas de raccourci vers les outils de développement).
  if (app.isPackaged) Menu.setApplicationMenu(null);
}

/** Politique de contenu de l'interface, posée par le protocole app:// (en plus de la balise meta). */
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

/** Adresses que l'interface peut faire ouvrir dans le navigateur. */
export function isOpenableUrl(url: string, serverUrl: string): boolean {
  try {
    const u = new URL(url);
    if (u.origin === new URL(serverUrl).origin) return true;
    // Explorateur Solana (paiements), Hugging Face (modèles et licences), sites des wallets (installation).
    const allowed = ["explorer.solana.com", "huggingface.co", "phantom.com", "phantom.app", "solflare.com"];
    return u.protocol === "https:" && allowed.includes(u.hostname);
  } catch {
    return false;
  }
}
