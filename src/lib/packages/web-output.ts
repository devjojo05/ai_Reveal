/**
 * Sortie d'une IA « web » (code JS/WASM), vérifiée avant d'atteindre l'interface : types connus,
 * images et sons uniquement en data: (aucune adresse externe qui servirait de traceur), taille bornée.
 * Partagé par l'app de bureau (exécution) et le serveur (vérification automatique des paquets).
 */

export interface WebRunOutput {
  type: "text" | "image" | "json" | "audio";
  text?: string;
  dataUrl?: string;
  data?: unknown;
}

export const MAX_WEB_OUTPUT_BYTES = 25 * 1024 * 1024;

export function sanitizeWebOutput(out: unknown): WebRunOutput | null {
  if (!out || typeof out !== "object") return null;
  const o = out as WebRunOutput;
  let size: number;
  try {
    size = JSON.stringify(o).length;
  } catch {
    return null;
  }
  if (size > MAX_WEB_OUTPUT_BYTES) return null;
  if (o.type === "text") return typeof o.text === "string" ? { type: "text", text: o.text } : null;
  if (o.type === "json") return o.data === undefined ? null : { type: "json", data: o.data };
  if (o.type === "image" || o.type === "audio") {
    const re = o.type === "image" ? /^data:image\/(png|jpeg|gif|webp|bmp);base64,[A-Za-z0-9+/=]+$/ : /^data:audio\/(wav|x-wav|mpeg|ogg|webm|flac|mp4);base64,[A-Za-z0-9+/=]+$/;
    return typeof o.dataUrl === "string" && re.test(o.dataUrl) ? { type: o.type, dataUrl: o.dataUrl } : null;
  }
  return null;
}

/** Page hôte du bac à sable : charge le module d'entrée, puis relaie les requêtes. Identique sur le bureau et au contrôle. */
export function webHostHtml(entry: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>runtime</title></head><body><script type="module">
const host = window.aimarketHost;
const ctx = {
  fileUrl: (p) => new URL(p, location.origin + "/").toString(),
  progress: (value, message) => host.progress({ value, message }),
};
let mod;
try {
  mod = await import(ctx.fileUrl(${JSON.stringify(entry)}));
  if (typeof mod.load === "function") await mod.load(ctx);
  host.ready({ ok: true });
} catch (e) {
  host.ready({ ok: false, error: String(e && e.message || e) });
}
host.onRequest(async (req) => {
  try {
    const out = await mod.run(req.input, ctx);
    host.reply(req.id, { ok: true, output: out });
  } catch (e) {
    host.reply(req.id, { ok: false, error: String(e && e.message || e) });
  }
});
</script></body></html>`;
}

/** Politique de contenu du bac à sable, pour une origine donnée (aimpkg: sur le bureau, 'self' au contrôle). */
export function webSandboxCsp(self: string) {
  return `default-src ${self}; script-src ${self} 'unsafe-inline' 'wasm-unsafe-eval'; worker-src ${self} blob:; connect-src ${self} data: blob:; img-src ${self} data: blob:; media-src ${self} data: blob:; style-src ${self} 'unsafe-inline'`;
}
