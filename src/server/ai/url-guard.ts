import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import http from "node:http";
import https from "node:https";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { Readable } from "node:stream";

/**
 * Protection SSRF : les URL fournies par les créateurs (connecteurs, webhooks)
 * ne doivent pas permettre d'atteindre le réseau interne de la plateforme.
 *
 * En développement, les adresses privées sont autorisées par défaut (pour
 * Ollama, LM Studio… sur la machine) ; en production elles sont refusées sauf
 * si ALLOW_PRIVATE_URLS=true.
 */
export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
  }
}

function privateAllowed() {
  const flag = process.env.ALLOW_PRIVATE_URLS;
  if (flag === "true") return true;
  if (flag === "false") return false;
  return process.env.NODE_ENV !== "production";
}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a = 0, b = 0] = ip.split(".").map(Number);
    return (
      a === 10 || a === 127 || a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivateAddress(v6.slice(7));
  return v6 === "::1" || v6 === "::" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80");
}

export async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError("URL invalide");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new UnsafeUrlError("Seuls http et https sont autorisés");
  if (url.username || url.password) throw new UnsafeUrlError("Identifiants interdits dans l'URL");
  if (privateAllowed()) return url;
  if (url.protocol !== "https:") throw new UnsafeUrlError("HTTPS obligatoire");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) throw new UnsafeUrlError("Adresse réseau interne refusée");
  return url;
}

/* ─── Requêtes sortantes protégées contre le « DNS rebinding » ───────── */

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * Résolution DNS vérifiée au moment même de la connexion : un nom qui résout vers une adresse
 * interne est refusé, même s'il pointait vers une adresse publique lors de la vérification
 * précédente (attaque par « DNS rebinding »).
 */
export function guardedLookup(hostname: string, options: { all?: boolean; family?: number } | number, callback: LookupCallback) {
  const opts = typeof options === "number" ? { family: options } : options;
  dnsLookup(hostname, { family: opts.family, all: true }, (err, addresses) => {
    if (err) return callback(err, "");
    const list = addresses as LookupAddress[];
    if (!privateAllowed() && (list.length === 0 || list.some((a) => isPrivateAddress(a.address)))) {
      return callback(Object.assign(new UnsafeUrlError("Adresse réseau interne refusée"), { code: "EUNSAFEADDR" }), "");
    }
    if (opts.all) return callback(null, list);
    callback(null, list[0]!.address, list[0]!.family);
  });
}

/**
 * `fetch` des URL fournies par les créateurs (connecteurs, webhooks, fichiers de modèles) :
 * contrôle de l'URL, puis connexion avec la résolution vérifiée ci-dessus. Les redirections ne
 * sont jamais suivies automatiquement (la réponse 3xx est rendue à l'appelant).
 */
export const guardedFetch: typeof fetch = async (input, init = {}) => {
  const url = await assertPublicUrl(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((v, k) => (headers[k] = v));
  const body = init.body == null ? undefined : typeof init.body === "string" ? init.body : init.body instanceof Uint8Array ? init.body : undefined;
  if (init.body != null && body === undefined) throw new TypeError("guardedFetch : corps texte ou binaire attendu");
  const mod = url.protocol === "https:" ? https : http;
  return new Promise<Response>((resolve, reject) => {
    const req = mod.request(url, { method: init.method ?? "GET", headers, lookup: guardedLookup as never, signal: init.signal ?? undefined }, (res) => {
      const h = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        if (Array.isArray(v)) v.forEach((x) => h.append(k, x));
        else if (v != null) h.set(k, String(v));
      }
      const status = res.statusCode ?? 502;
      const noBody = status === 204 || status === 304 || (init.method ?? "GET").toUpperCase() === "HEAD";
      if (noBody) res.resume();
      resolve(new Response(noBody ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), { status, statusText: res.statusMessage, headers: h }));
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
};
