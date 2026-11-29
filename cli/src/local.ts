import { chmod, mkdir, open, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { encryptFile, newContentKey, type EncryptResult } from "../../src/lib/packages/format";
import { Api, ApiError } from "./api";
import { ManifestError, type LocalSpec, type Manifest } from "./manifest";
import type { Product, VersionPackage } from "./deploy";
import { packageLabel, type Reporter } from "./report";

/**
 * IA locales : le modèle est chiffré sur le poste du développeur (clé propre à la version),
 * puis envoyé à la plateforme par morceaux avec reprise — ou publié par le développeur sur son
 * propre hébergement. La plateforme contrôle le paquet, l'équipe le valide, il est signé.
 * Ce module sert à la CLI et à l'app de bureau.
 */

export interface ResolvedLocalFile {
  path: string;
  src: string;
  role: "MODEL" | "CODE" | "ASSET";
  url?: string;
  size: number;
}

/** Fichiers du paquet, résolus et vérifiés sur le disque. */
export async function resolveLocalFiles(dir: string, l: LocalSpec): Promise<ResolvedLocalFile[]> {
  const specs = [
    ...(l.model ? [{ path: path.basename(l.model), src: l.model, role: "MODEL" as const }] : []),
    ...(l.variants ?? []).map((v) => ({ path: v.path ?? path.basename(v.src), src: v.src, role: "MODEL" as const, url: v.url })),
    ...(l.files ?? []).map((f) => ({ path: f.path, src: f.src, role: f.role ?? (/\.(m?js|wasm)$/i.test(f.path) && l.runtime === "web" ? ("CODE" as const) : ("MODEL" as const)), url: f.url })),
  ];
  const issues: string[] = [];
  const out: ResolvedLocalFile[] = [];
  for (const f of specs) {
    const abs = path.resolve(dir, f.src);
    const info = await stat(abs).catch(() => null);
    if (!info?.isFile()) {
      issues.push(`local : fichier introuvable (${f.src})`);
      continue;
    }
    const url = "url" in f && f.url ? f.url : typeof l.hosting === "object" ? `${l.hosting.baseUrl.replace(/\/+$/, "")}/${f.path}.aimenc` : undefined;
    out.push({ path: f.path, src: abs, role: f.role, url, size: info.size });
  }
  if (l.runtime === "web" && !out.some((f) => f.role === "CODE")) issues.push("local : au moins un fichier de code (.js) est attendu pour une IA « web »");
  if (new Set(out.map((f) => f.path.toLowerCase())).size !== out.length) issues.push("local : deux fichiers portent le même nom");
  if (issues.length) throw new ManifestError(issues);
  return out;
}

/** Textes et schéma résolus par prepare() (« file: »). */
export interface LocalExtras {
  presets?: { id: string; label: string; systemPrompt: string; temperature?: number }[];
  jsonSchema?: Record<string, unknown>;
}

const defined = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** Configuration d'exécution envoyée au serveur (signée avec le paquet). */
export function runtimeConfig(m: Manifest, systemPrompt: string | undefined, extras: LocalExtras = {}, files: ResolvedLocalFile[] = []): Record<string, unknown> {
  const l = m.local!;
  const c = l.config;
  const card = l.card ? defined(l.card as Record<string, unknown>) : undefined;
  if (l.runtime !== "llama.cpp") {
    return defined({ entry: c.entry ?? "index.js", input: c.input ?? "text", output: c.output ?? "text", gpu: c.gpu ?? false, starters: c.starters, card, minRamGb: c.minRamGb, minVramGb: c.minVramGb });
  }
  // Variantes : déclarées, ou une par fichier GGUF quand il y en a plusieurs (comme le serveur).
  const models = files.filter((f) => f.role === "MODEL");
  const variants = l.variants?.length
    ? l.variants.map((v) => defined({ file: v.path ?? path.basename(v.src), label: v.label, description: v.description }))
    : models.length > 1
      ? models.map((f) => ({ file: f.path, label: f.path.replace(/\.gguf$/i, "") }))
      : undefined;
  return defined({
    contextSize: c.contextSize, systemPrompt, temperature: c.temperature, topP: c.topP, topK: c.topK, minP: c.minP, repeatPenalty: c.repeatPenalty,
    maxTokens: c.maxTokens, seed: c.seed, stop: c.stop, userAdjustable: c.userAdjustable,
    presets: extras.presets?.map((p) => defined(p as Record<string, unknown>)), starters: c.starters, jsonSchema: extras.jsonSchema,
    variants, card, minRamGb: c.minRamGb, minVramGb: c.minVramGb,
  });
}

/** Comparaison profonde indépendante de l'ordre des clés (le serveur renvoie la configuration normalisée). */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined && x !== null).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

/* ─── Chiffrement local (mis en cache par version) ─────────────────── */

interface BuildEntry {
  path: string;
  src: string;
  srcSize: number;
  srcMtimeMs: number;
  result: { size: string; encryptedSize: string; chunkSize: number; sha256Plain: string; sha256Encrypted: string };
}
export interface BuiltFile extends ResolvedLocalFile {
  encPath: string;
  result: EncryptResult;
}

const toStored = (r: EncryptResult) => ({ size: r.size.toString(), encryptedSize: r.encryptedSize.toString(), chunkSize: r.chunkSize, sha256Plain: r.sha256Plain, sha256Encrypted: r.sha256Encrypted });
const fromStored = (r: BuildEntry["result"]): EncryptResult => ({ size: BigInt(r.size), encryptedSize: BigInt(r.encryptedSize), chunkSize: r.chunkSize, sha256Plain: r.sha256Plain, sha256Encrypted: r.sha256Encrypted });

/**
 * Chiffre les fichiers dans .aimarket/build/<version>/ (clé de contenu dans `key`, jamais versionnée).
 * Un fichier inchangé (taille et date) n'est pas rechiffré.
 */
export async function buildPackage(dir: string, version: string, files: ResolvedLocalFile[], report: Reporter): Promise<{ key: Buffer; files: BuiltFile[]; buildDir: string }> {
  const buildDir = path.join(dir, ".aimarket", "build", version);
  await mkdir(buildDir, { recursive: true });
  const keyFile = path.join(buildDir, "key");
  let key: Buffer;
  try {
    key = Buffer.from((await readFile(keyFile, "utf8")).trim(), "base64url");
    if (key.length !== 32) throw new Error("clé invalide");
  } catch {
    key = newContentKey();
    await writeFile(keyFile, key.toString("base64url"), { encoding: "utf8", mode: 0o600 });
    await chmod(keyFile, 0o600).catch(() => undefined);
  }
  const indexFile = path.join(buildDir, "build.json");
  let entries: BuildEntry[] = [];
  try {
    entries = (JSON.parse(await readFile(indexFile, "utf8")) as { files: BuildEntry[] }).files;
  } catch {
    entries = [];
  }

  const built: BuiltFile[] = [];
  for (const f of files) {
    const info = await stat(f.src);
    const encPath = path.join(buildDir, `${f.path.replaceAll("/", "__")}.aimenc`);
    const cached = entries.find((e) => e.path === f.path && e.src === f.src && e.srcSize === info.size && e.srcMtimeMs === info.mtimeMs);
    const encInfo = cached ? await stat(encPath).catch(() => null) : null;
    let result: EncryptResult;
    if (cached && encInfo && BigInt(encInfo.size) === BigInt(cached.result.encryptedSize)) {
      result = fromStored(cached.result);
      report.step(`${f.path} : déjà chiffré`);
    } else {
      result = await encryptFile(f.src, encPath, key, { onProgress: (d, t) => report.progress(`chiffrement ${f.path}`, Number(d), Number(t)) });
      if (result.size === 0n) report.progress(`chiffrement ${f.path}`, 0, 0);
      entries = entries.filter((e) => e.path !== f.path);
      entries.push({ path: f.path, src: f.src, srcSize: info.size, srcMtimeMs: info.mtimeMs, result: toStored(result) });
    }
    built.push({ ...f, encPath, result });
  }
  await writeFile(indexFile, `${JSON.stringify({ version, files: entries }, null, 2)}\n`, "utf8");
  return { key, files: built, buildDir };
}

/* ─── Envoi avec reprise ───────────────────────────────────────────── */

const PART = 16 * 1024 * 1024;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function uploadFiles(api: Api, pkg: VersionPackage, built: BuiltFile[], report: Reporter) {
  for (const sf of pkg.files) {
    if (sf.hosting !== "PLATFORM") continue;
    const local = built.find((b) => b.path === sf.path);
    if (!local) throw new ManifestError([`fichier ${sf.path} absent du dossier de build`]);
    const total = BigInt(sf.encryptedSize);
    let offset = BigInt(sf.uploadedBytes);
    if (offset === total) continue;
    const fh = await open(local.encPath, "r");
    try {
      const buf = Buffer.alloc(PART);
      let failures = 0;
      while (offset < total) {
        const len = Number(total - offset < BigInt(PART) ? total - offset : BigInt(PART));
        const { bytesRead } = await fh.read(buf, 0, len, Number(offset));
        if (bytesRead !== len) throw new ManifestError([`lecture impossible de ${local.encPath}`]);
        try {
          const r = await api.request<{ uploadedBytes: string }>("PUT", `/api/v1/studio/packages/${pkg.id}/files/${sf.id}`, undefined, {
            raw: new Uint8Array(buf.subarray(0, len)),
            headers: { "content-type": "application/octet-stream", "x-upload-offset": offset.toString() },
          });
          offset = BigInt(r.uploadedBytes);
          failures = 0;
          report.progress(`envoi ${sf.path}`, Number(offset), Number(total));
        } catch (e) {
          // Désynchronisation (coupure pendant un envoi) : le serveur indique où reprendre.
          if (e instanceof ApiError && e.code === "offset_mismatch" && typeof e.details?.uploadedBytes === "string") {
            offset = BigInt(e.details.uploadedBytes);
            continue;
          }
          if (e instanceof ApiError && (e.status === 0 || e.status >= 500) && failures < 5) {
            failures++;
            report.warn(`envoi interrompu (${e.code}), nouvelle tentative ${failures}/5…`);
            await sleep(1000 * 2 ** failures);
            continue;
          }
          throw e;
        }
      }
    } finally {
      await fh.close();
    }
  }
}

export async function waitForChecks(api: Api, packageId: string, report: Reporter, timeoutMs = 60 * 60_000): Promise<VersionPackage> {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  for (;;) {
    const p = await api.get<VersionPackage>(`/api/v1/studio/packages/${packageId}`);
    if (p.status !== last) {
      report.step(`paquet : ${packageLabel(p.status)}`);
      last = p.status;
    }
    if (p.status !== "CHECKING") return p;
    if (Date.now() > deadline) return p;
    await sleep(2000);
  }
}

function reportChecks(p: VersionPackage, report: Reporter) {
  for (const c of p.checks ?? []) {
    if (c.status === "failed") report.warn(`contrôle échoué · ${c.name} : ${c.detail}`);
    else if (c.status === "warning") report.warn(`à vérifier · ${c.name} : ${c.detail}`);
    else if (c.status === "skipped") report.step(`non effectué · ${c.name} : ${c.detail}`);
    else report.step(`${c.name} : ${c.detail}`);
  }
}

/**
 * Version d'une IA locale. Une version déjà envoyée n'est jamais modifiée : contenu ou configuration
 * différents → il faut incrémenter « version ». Un envoi interrompu reprend où il s'était arrêté.
 * Renvoie l'état du paquet.
 */
export async function syncLocalVersion(
  api: Api,
  ctx: { dir: string; m: Manifest; product: Product; files: ResolvedLocalFile[]; systemPrompt: string | undefined; extras?: LocalExtras; wait: boolean },
  report: Reporter,
): Promise<string> {
  const { m, product } = ctx;
  const config = runtimeConfig(m, ctx.systemPrompt, ctx.extras, ctx.files);
  const build = await buildPackage(ctx.dir, m.version, ctx.files, report);
  const existing = product.versions.find((v) => v.version === m.version);
  let pkg: VersionPackage;

  const existingPkg = existing?.package ?? null;
  const unchanged =
    existingPkg &&
    existingPkg.files.length === build.files.length &&
    build.files.every((b) => existingPkg.files.some((f) => f.path === b.path && f.sha256Plain === b.result.sha256Plain && (!f.sha256Encrypted || f.sha256Encrypted === b.result.sha256Encrypted))) &&
    canonical(existingPkg.config ?? {}) === canonical(config);
  // Version jamais distribuée (envoi inachevé, refusée) et modifiée : remplacée sous le même numéro.
  const replace = Boolean(existingPkg && !unchanged && ["UPLOADING", "CHECK_FAILED", "REJECTED"].includes(existingPkg.status));
  if (existing && !replace) {
    if (!existingPkg) throw new ManifestError([`la version ${m.version} existe déjà (sans paquet) : incrémentez « version »`]);
    if (!unchanged) throw new ManifestError([`la version ${m.version} a déjà été distribuée avec un autre contenu ou une autre configuration : incrémentez « version » dans aimarket.json`]);
    pkg = existingPkg;
    if (pkg.status !== "UPLOADING" && pkg.status !== "CHECK_FAILED") {
      report.step(`version ${m.version} inchangée (${packageLabel(pkg.status)})`);
      return pkg.status;
    }
    if (pkg.status === "CHECK_FAILED") report.step("nouvelle vérification de la version (fichiers inchangés)");
  } else {
    if (replace) report.step(`version ${m.version} jamais distribuée : remplacée par le nouveau contenu`);
    pkg = await api.post<VersionPackage>(`/api/v1/studio/products/${product.id}/packages`, {
      ...(replace ? { replace: true } : {}),
      version: m.version,
      changelog: m.changelog,
      runtime: m.local!.runtime === "llama.cpp" ? "LLAMA_CPP" : "WEB",
      config,
      contentKey: build.key.toString("base64url"),
      files: build.files.map((b) => ({
        path: b.path, role: b.role, size: b.result.size.toString(), encryptedSize: b.result.encryptedSize.toString(), chunkSize: b.result.chunkSize,
        sha256Plain: b.result.sha256Plain, sha256Encrypted: b.result.sha256Encrypted,
        hosting: b.url ? "EXTERNAL" : "PLATFORM", ...(b.url ? { url: b.url } : {}),
      })),
    });
    report.step(`version ${m.version} déclarée`);
  }

  const external = build.files.filter((b) => b.url);
  if (external.length) {
    report.step("fichiers hébergés chez vous : publiez-les à ces adresses avant les contrôles");
    for (const b of external) report.step(`  ${b.encPath}  →  ${b.url}`);
  }
  await uploadFiles(api, pkg, build.files, report);
  pkg = await api.post<VersionPackage>(`/api/v1/studio/packages/${pkg.id}/finalize`);
  if (!ctx.wait) {
    report.step("contrôles automatiques lancés (suivi : aimarket status)");
    return pkg.status;
  }
  pkg = await waitForChecks(api, pkg.id, report);
  reportChecks(pkg, report);
  // Décision de la vérification automatique, expliquée au développeur.
  if (pkg.status === "APPROVED") report.ok(`version ${m.version} validée par la vérification automatique et signée : distribuée aux acheteurs (badge orange, vert après une vérification par l'équipe)`);
  else if (pkg.status === "IN_REVIEW") report.warn(pkg.reviewNote ?? "en attente d'un administrateur");
  else if (pkg.status === "CHECK_FAILED") report.warn(`version refusée : corrigez les points ci-dessus, puis relancez aimarket deploy (même numéro de version possible)`);
  return pkg.status;
}
