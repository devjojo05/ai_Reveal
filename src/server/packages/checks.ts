import { spawn } from "node:child_process";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, open, readFile, rm, statfs, type FileHandle } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { PackageFile, Prisma } from "@prisma/client";
import type Anthropic from "@anthropic-ai/sdk";
import { db } from "../db";
import { audit } from "../audit";
import { decryptSecret } from "../crypto/secrets";
import { assertPublicUrl, guardedFetch } from "../ai/url-guard";
import { getSetting } from "../settings";
import { emitEvent } from "../developers/events";
import { aiPolicyReview, heuristicPolicy, licenseCheck, listingTexts } from "../review/policy";
import { createStreamDecryptor } from "@/lib/packages/format";
import { ByteReader, readGguf, summarize, type ModelSummary } from "@/lib/packages/gguf";
import { minFreeDiskBytes, platformSigningKey, storagePath } from "./common";
import { runModelVerifier, verifyTimeoutMs, type ModelVerifier, type ModelVerifyInfo } from "./model-verify";
import { runWebVerifier, type WebVerifier } from "./web-verify";

/**
 * Vérification automatique d'un paquet, qui remplace la validation manuelle :
 *  - intégrité : chaque fichier (hébergé par la plateforme ou chez le développeur) est relu en entier,
 *    déchiffré bloc par bloc (authentifié) ; tailles et empreintes doivent correspondre à la déclaration ;
 *  - format : un modèle llama.cpp doit être un vrai fichier GGUF ;
 *  - modèle (chaque variante) : chargé par le vrai moteur llama.cpp dans un processus isolé, chaque
 *    tenseur validé, tokeniseur testé, vraie génération de texte, ressources nécessaires mesurées ;
 *  - code (IA en JS/WASM) : antivirus, relevé des API sensibles, puis exécution réelle dans un Chromium
 *    sans réseau, où la moindre tentative de connexion vaut refus ;
 *  - contenu : règles automatiques et relecture par Claude (si configurée) de la fiche et des prompts ;
 *  - licence : une licence non commerciale interdit les offres payantes.
 * Décision : tout réussi → paquet signé et publié (badge orange, vert après une vérification manuelle) ;
 * un échec → refusé avec les raisons ; un contrôle indispensable impossible sur ce serveur (moteur ou
 * navigateur absent, modèle trop gros, relecture exigée non configurée) → en attente d'un administrateur.
 * Aucun contrôle n'est présenté comme réussi s'il n'a pas eu lieu : il est alors « non effectué » avec la raison.
 */

export type CheckStatus = "ok" | "failed" | "warning" | "skipped";
export interface CheckResult {
  name: string;
  status: CheckStatus;
  detail: string;
  /** Contrôle indispensable qui n'a pas pu avoir lieu : la décision revient à un administrateur. */
  hold?: boolean;
}

const STALE_MS = 30 * 60_000;
const MAX_SCANNED_BYTES = 512 * 1024 * 1024;

/** File d'attente producteur → consommateur, avec contre-pression (le lecteur GGUF tire les blocs déchiffrés). */
function pullQueue(max = 4) {
  const items: Buffer[] = [];
  let ended = false;
  let closed = false;
  let waiter: ((b: Buffer | null) => void) | null = null;
  let space: (() => void) | null = null;
  return {
    next(): Promise<Buffer | null> {
      if (items.length) {
        const b = items.shift()!;
        space?.();
        space = null;
        return Promise.resolve(b);
      }
      if (ended) return Promise.resolve(null);
      return new Promise((r) => (waiter = r));
    },
    async push(b: Buffer) {
      if (closed) return;
      if (waiter) {
        const w = waiter;
        waiter = null;
        return w(b);
      }
      items.push(b);
      if (items.length >= max) await new Promise<void>((r) => (space = r));
    },
    end() {
      ended = true;
      waiter?.(null);
      waiter = null;
    },
    /** Le consommateur a fini (ou échoué) : les blocs suivants sont ignorés. */
    close() {
      closed = true;
      items.length = 0;
      space?.();
      space = null;
    },
  };
}

async function* platformSource(storageKey: string): AsyncGenerator<Buffer> {
  for await (const chunk of createReadStream(storagePath(storageKey), { highWaterMark: 1 << 20 })) yield chunk as Buffer;
}

/** Téléchargement d'un fichier externe : https, adresses publiques uniquement, redirections contrôlées une à une. */
async function* externalSource(rawUrl: string, fetchImpl: typeof fetch = guardedFetch): AsyncGenerator<Buffer> {
  let url = rawUrl;
  let res: Response | null = null;
  for (let hop = 0; hop < 6; hop++) {
    await assertPublicUrl(url);
    res = await fetchImpl(url, { redirect: "manual", headers: { "user-agent": "aimarket-package-check/1" } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = new URL(res.headers.get("location")!, url).toString();
      continue;
    }
    break;
  }
  if (!res || !res.ok || !res.body) throw new Error(`download_failed:${res?.status ?? "redirects"}`);
  const reader = res.body.getReader();
  for (;;) {
    const stall = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("download_stalled")), 120_000).unref());
    const { done, value } = await Promise.race([reader.read(), stall]);
    if (done) return;
    yield Buffer.from(value);
  }
}

/* ─── Antivirus ────────────────────────────────────────────────────── */

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number | null; out: string } | null> {
  return new Promise((resolve) => {
    let out = "";
    let child;
    try {
      child = spawn(cmd, args, { windowsHide: true });
    } catch {
      return resolve(null);
    }
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (out += d));
    child.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out: out.slice(-2000) });
    });
  });
}

/** ClamAV (serveurs Linux) ou Microsoft Defender (Windows). Absent : contrôle « non effectué », jamais « réussi ». */
export async function scanWithAntivirus(file: string): Promise<CheckResult> {
  const name = `antivirus:${path.basename(file)}`;
  const clam = process.env.CLAMSCAN_PATH || "clamscan";
  const c = await run(clam, ["--no-summary", file], 300_000);
  if (c && (c.code === 0 || c.code === 1)) {
    return c.code === 0 ? { name, status: "ok", detail: "ClamAV : aucune menace" } : { name, status: "failed", detail: `ClamAV : ${c.out.trim().slice(0, 300)}` };
  }
  const defender = path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Windows Defender", "MpCmdRun.exe");
  if (process.platform === "win32" && existsSync(defender)) {
    const d = await run(defender, ["-Scan", "-ScanType", "3", "-File", path.resolve(file), "-DisableRemediation"], 300_000);
    // Code 2 = menace trouvée OU erreur d'analyse (« Failed with hr = … ») : la sortie fait la différence.
    if (d && d.code === 0) return { name, status: "ok", detail: "Microsoft Defender : aucune menace" };
    if (d && d.code === 2 && !/failed with hr/i.test(d.out)) return { name, status: "failed", detail: `Microsoft Defender : menace détectée${/Threat\s*:?\s*(\S+)/i.exec(d.out)?.[1] ? ` (${/Threat\s*:?\s*(\S+)/i.exec(d.out)![1]})` : ""}` };
    return { name, status: "skipped", detail: `Microsoft Defender n'a pas pu analyser le fichier (code ${d?.code ?? "?"})` };
  }
  return { name, status: "skipped", detail: "Configuration requise : aucun antivirus (ClamAV ou Microsoft Defender) sur le serveur" };
}

/** Relevé des API sensibles dans le code d'une IA (le bac à sable bloque déjà le réseau et les fichiers). */
export function analyzeCode(source: string): CheckResult {
  const patterns: [RegExp, string][] = [
    [/\bfetch\s*\(/, "fetch"], [/XMLHttpRequest/, "XMLHttpRequest"], [/\bWebSocket\b/, "WebSocket"], [/\bEventSource\b/, "EventSource"],
    [/importScripts\s*\(/, "importScripts"], [/\beval\s*\(/, "eval"], [/new\s+Function\s*\(/, "new Function"],
    [/import\s*\(\s*["'`]https?:/, "import distant"], [/navigator\.sendBeacon/, "sendBeacon"], [/require\s*\(\s*["'](child_process|fs|net)["']/, "modules Node"],
    [/RTCPeerConnection|RTCDataChannel/, "WebRTC"], [/new\s+Worker\s*\(|SharedWorker/, "workers"],
  ];
  const found = patterns.filter(([re]) => re.test(source)).map(([, label]) => label);
  return found.length
    ? { name: "code:api", status: "warning", detail: `API relevées (bloquées ou inutilisables dans le bac à sable, comportement vérifié par l'exécution réelle) : ${found.join(", ")}` }
    : { name: "code:api", status: "ok", detail: "Aucune API réseau ou d'évaluation dynamique relevée" };
}

/* ─── Contrôle d'un fichier ────────────────────────────────────────── */

interface FileCheckOutput {
  results: CheckResult[];
  model?: ModelSummary;
  /** Contenu déchiffré conservé pour la suite des contrôles (supprimé avec le dossier temporaire). */
  plainPath: string | null;
}

async function checkFile(file: PackageFile, key: Buffer, runtime: "LLAMA_CPP" | "WEB", opts: { fetchImpl?: typeof fetch; tmpDir: string; keepAll: boolean }): Promise<FileCheckOutput> {
  const results: CheckResult[] = [];
  const wantsGguf = runtime === "LLAMA_CPP" && file.role === "MODEL";
  // Contenu déchiffré gardé le temps des contrôles : code (antivirus), modèle (test par le moteur), IA web (bac à sable).
  const keepPlain = opts.keepAll || (file.role !== "MODEL" && file.size <= BigInt(MAX_SCANNED_BYTES));
  const queue = wantsGguf ? pullQueue() : null;
  const ggufPromise = queue ? readGguf(new ByteReader(() => queue.next())).then(summarize).finally(() => queue.close()) : null;
  ggufPromise?.catch(() => undefined);
  const plainPath = keepPlain ? path.join(opts.tmpDir, ...file.path.split("/")) : null;
  if (plainPath) await mkdir(path.dirname(plainPath), { recursive: true });
  let plainHandle: FileHandle | null = plainPath ? await open(plainPath, "w") : null;

  try {
    const decryptor = createStreamDecryptor(key, async (plain) => {
      await queue?.push(plain);
      if (plainHandle) await plainHandle.write(plain);
    });
    const source = file.hosting === "PLATFORM" ? platformSource(file.storageKey!) : externalSource(file.url!, opts.fetchImpl);
    for await (const piece of source) await decryptor.push(piece);
    const r = decryptor.end();
    queue?.end();
    const problems: string[] = [];
    if (r.encryptedSize !== file.encryptedSize) problems.push(`taille chiffrée ${r.encryptedSize} au lieu de ${file.encryptedSize}`);
    if (r.sha256Encrypted !== file.sha256Encrypted) problems.push("empreinte du fichier chiffré différente de la déclaration");
    if (r.plainSize !== file.size) problems.push(`taille ${r.plainSize} au lieu de ${file.size}`);
    if (r.sha256Plain !== file.sha256Plain) problems.push("empreinte du contenu différente de la déclaration");
    results.push(problems.length
      ? { name: `integrity:${file.path}`, status: "failed", detail: problems.join(" ; ") }
      : { name: `integrity:${file.path}`, status: "ok", detail: `${file.hosting === "PLATFORM" ? "hébergé par la plateforme" : "hébergé par le développeur"}, ${r.plainSize} octets, déchiffrement vérifié` });
  } catch (e) {
    queue?.end();
    const code = e instanceof Error ? e.message : String(e);
    results.push({ name: `integrity:${file.path}`, status: "failed", detail: `lecture ou déchiffrement impossible (${code})` });
  } finally {
    await plainHandle?.close();
    plainHandle = null;
  }

  let model: ModelSummary | undefined;
  if (ggufPromise) {
    try {
      model = await ggufPromise;
      results.push({ name: `format:${file.path}`, status: "ok", detail: `GGUF v${model.ggufVersion} · ${model.architecture ?? "architecture inconnue"}${model.quantization ? ` · ${model.quantization}` : ""}${model.contextLength ? ` · contexte ${model.contextLength}` : ""}` });
    } catch (e) {
      results.push({ name: `format:${file.path}`, status: "failed", detail: `pas un modèle GGUF valide (${e instanceof Error ? e.message : e})` });
    }
  } else if (file.role === "MODEL") {
    results.push({ name: `format:${file.path}`, status: "skipped", detail: "fichier de données lu par le code de l'IA : format libre" });
  }

  const intact = results.every((r) => r.status !== "failed");
  if (plainPath && intact && file.role !== "MODEL") {
    const av = await scanWithAntivirus(plainPath);
    // Le code s'exécute chez les acheteurs : son analyse antivirus est indispensable.
    results.push(file.role === "CODE" && av.status === "skipped" ? { ...av, hold: true } : av);
    if (file.role === "CODE") {
      const text = await readFile(plainPath, "utf8");
      results.push(analyzeCode(text));
    }
  } else if (file.role === "MODEL") {
    results.push({ name: `antivirus:${file.path}`, status: "skipped", detail: "poids du modèle : données non exécutables, format contrôlé" });
  }
  return { results, model, plainPath: intact ? plainPath : null };
}

/* ─── Contrôle d'un paquet et décision ─────────────────────────────── */

export interface CheckOptions {
  fetchImpl?: typeof fetch;
  /** Tests : vérificateurs et relecture remplaçables. */
  verifyModel?: ModelVerifier;
  verifyWeb?: WebVerifier;
  aiClient?: Pick<Anthropic, "beta">;
}

export interface VariantInfo {
  fileId: string;
  file: string;
  label: string;
  sizeBytes: string;
  quantization: string | null;
  minRamGb: number | null;
  minVramGb: number | null;
  tokensPerSecond: number | null;
}

const LLAMA_TEST_PROMPT = "Bonjour ! Présente-toi en une phrase.";

async function freeBytes(dir: string) {
  const s = await statfs(dir, { bigint: true });
  return s.bavail * s.bsize;
}

const summaryOf = (list: CheckResult[]) => list.map((r) => `${r.name} : ${r.detail}`).join(" · ").slice(0, 1800);

type LlamaCfg = Record<string, unknown> & {
  contextSize?: number;
  systemPrompt?: string;
  presets?: { systemPrompt?: string }[];
  starters?: string[];
  jsonSchema?: unknown;
  variants?: { file: string; label: string }[];
  card?: { license?: string };
  entry?: string;
  input?: "text" | "messages" | "image" | "audio";
  output?: "text" | "image" | "audio" | "json";
  gpu?: boolean;
};

/**
 * Exécute les contrôles d'un paquet en CHECKING, puis décide. Réservation atomique : un seul contrôle
 * à la fois, repris par le worker s'il a été interrompu depuis plus de 30 minutes.
 */
export async function runPackageChecks(packageId: string, opts: CheckOptions = {}) {
  const now = new Date();
  const { count } = await db.modelPackage.updateMany({
    where: { id: packageId, status: "CHECKING", OR: [{ checkStartedAt: null }, { checkStartedAt: { lt: new Date(now.getTime() - STALE_MS) } }] },
    data: { checkStartedAt: now },
  });
  if (count !== 1) return null;

  const pkg = await db.modelPackage.findUniqueOrThrow({
    where: { id: packageId },
    include: {
      files: { orderBy: { path: "asc" } },
      version: { select: { version: true } },
      product: { include: { plans: { where: { active: true }, select: { kind: true } }, creator: { select: { userId: true } } } },
    },
  });
  const [auto, maxLoadGb, aiPolicy, aiModel] = await Promise.all([getSetting("review.auto"), getSetting("review.max_load_gb"), getSetting("review.ai_policy"), getSetting("review.ai_model")]);
  const maxLoadBytes = maxLoadGb * 2 ** 30;
  const cfg = (pkg.config ?? {}) as LlamaCfg;
  const key = Buffer.from(decryptSecret(pkg.contentKeyEncrypted), "base64");
  const tmpRoot = process.env.REVIEW_TMP_DIR ? path.resolve(/*turbopackIgnore: true*/ process.env.REVIEW_TMP_DIR) : os.tmpdir();
  await mkdir(tmpRoot, { recursive: true });
  const tmpDir = await mkdtemp(path.join(tmpRoot, "aim-check-"));
  const results: CheckResult[] = [];
  const variants: VariantInfo[] = [];
  const modelCount = pkg.files.filter((f) => f.role === "MODEL").length;
  let model: ModelSummary | undefined;
  let modelInfo: ModelVerifyInfo | undefined;
  let sample: string | null = null;
  try {
    // Contenu complet nécessaire au test réel : IA web (tous ses fichiers), modèle (chaque variante).
    const total = pkg.files.reduce((n, f) => n + f.size, 0n);
    const room = (await freeBytes(tmpRoot)) - minFreeDiskBytes();
    const keepWeb = pkg.runtime === "WEB" && total <= BigInt(maxLoadBytes) && total <= room;
    for (const file of pkg.files) {
      // Un seul modèle déchiffré à la fois sur le disque : testé puis supprimé avant le suivant.
      const keepModel = pkg.runtime === "LLAMA_CPP" && file.role === "MODEL" && file.size <= BigInt(maxLoadBytes) && file.size <= room;
      const out = await checkFile(file, key, pkg.runtime, { fetchImpl: opts.fetchImpl, tmpDir, keepAll: keepWeb || keepModel });
      results.push(...out.results);
      model ??= out.model;
      if (pkg.runtime !== "LLAMA_CPP" || file.role !== "MODEL" || out.results.some((r) => r.status === "failed")) continue;

      const tag = (n: string) => (modelCount > 1 ? `${n}:${file.path}` : n);
      const label = cfg.variants?.find((v) => v.file === file.path)?.label ?? file.path.replace(/\.gguf$/i, "");
      if (!out.plainPath) {
        results.push({
          name: tag("model:load"), status: "skipped", hold: true,
          detail: file.size > BigInt(maxLoadBytes)
            ? `modèle de ${(Number(file.size) / 2 ** 30).toFixed(1)} Go, au-delà de la limite de chargement du serveur (${maxLoadGb} Go, réglage review.max_load_gb)`
            : "espace disque insuffisant sur le serveur pour tester ce modèle",
        });
        continue;
      }
      const v = await (opts.verifyModel ?? runModelVerifier)({
        modelPath: out.plainPath,
        contextSize: typeof cfg.contextSize === "number" ? cfg.contextSize : undefined,
        systemPrompt: cfg.presets?.[0]?.systemPrompt ?? cfg.systemPrompt,
        prompt: cfg.starters?.[0] ?? LLAMA_TEST_PROMPT,
        jsonSchema: cfg.jsonSchema,
        maxLoadBytes,
        timeoutMs: verifyTimeoutMs(Number(file.size)),
      });
      results.push(...v.checks.map((c) => ({ ...c, name: tag(c.name) })));
      modelInfo ??= v.info;
      sample ??= v.info.sample ?? null;
      variants.push({
        fileId: file.id, file: file.path, label, sizeBytes: file.size.toString(), quantization: out.model?.quantization ?? null,
        minRamGb: v.info.minRamGb ?? null, minVramGb: v.info.minVramGb ?? null, tokensPerSecond: v.info.tokensPerSecond ?? null,
      });
      await rm(out.plainPath, { force: true });
    }

    if (pkg.runtime === "WEB" && results.every((r) => r.status !== "failed")) {
      if (!keepWeb) {
        results.push({ name: "sandbox:run", status: "skipped", hold: true, detail: `paquet de ${(Number(total) / 2 ** 30).toFixed(1)} Go, trop gros pour le test réel sur ce serveur (limite ${maxLoadGb} Go ou espace disque)` });
      } else {
        results.push(...(await (opts.verifyWeb ?? runWebVerifier)({ dir: tmpDir, entry: cfg.entry ?? "index.js", input: cfg.input ?? "text", output: cfg.output ?? "text", gpu: cfg.gpu })));
      }
    }

    // Contenu de la publication : fiche, prompts, suggestions, fiche du modèle, exemple de réponse.
    const texts = listingTexts(pkg.product, cfg);
    results.push(heuristicPolicy(texts));
    if (aiPolicy !== "off" && results.every((r) => r.status !== "failed")) {
      results.push(await aiPolicyReview(texts, sample, { model: aiModel, required: aiPolicy === "required", client: opts.aiClient }));
    }
    results.push(licenseCheck({ declared: cfg.card?.license ?? null, inFile: modelInfo?.license ?? null, paidPlans: pkg.product.plans.filter((p) => p.kind !== "FREE").length }));
    if (!platformSigningKey()) results.push({ name: "platform:signing", status: "skipped", hold: true, detail: "Configuration requise : clé de signature de la plateforme (PACKAGE_SIGNING_KEY)" });
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }

  const failed = results.filter((r) => r.status === "failed");
  const held = results.filter((r) => r.status === "skipped" && r.hold);
  const totalSize = pkg.files.reduce((n, f) => n + f.size, 0n);
  const status = failed.length ? "CHECK_FAILED" : "IN_REVIEW";
  const reviewNote = failed.length
    ? `Refusé par la vérification automatique — ${summaryOf(failed)}`
    : held.length
      ? `En attente d'un administrateur — ${summaryOf(held)}`
      : auto
        ? null
        : "En attente d'un administrateur (vérification automatique désactivée)";
  await db.modelPackage.update({
    where: { id: packageId },
    data: {
      status,
      checks: results as unknown as Prisma.InputJsonValue,
      metadata: {
        totalSize: totalSize.toString(),
        fileCount: pkg.files.length,
        ...(model ? { model: { ...model, ...(modelInfo ? { license: modelInfo.license ?? null, minRamGb: modelInfo.minRamGb ?? null, minVramGb: modelInfo.minVramGb ?? null, chatWrapper: modelInfo.chatWrapper ?? null, tokensPerSecond: modelInfo.tokensPerSecond ?? null } : {}) } } : {}),
        ...(variants.length ? { variants } : {}),
      } as unknown as Prisma.InputJsonValue,
      reviewNote,
      checkStartedAt: null,
    },
  });
  await audit({ action: "package.checked", targetType: "package", targetId: packageId, metadata: { status, failed: failed.map((r) => r.name), held: held.map((r) => r.name) } });

  let final: "CHECK_FAILED" | "IN_REVIEW" | "APPROVED" = status;
  if (status === "IN_REVIEW" && !held.length && auto) {
    const { approvePackage } = await import("./review");
    await approvePackage(null, packageId, `Validé par la vérification automatique (${results.filter((r) => r.status === "ok").length} contrôles réussis)`);
    final = "APPROVED";
  }
  await emitEvent(db, pkg.product.creator.userId, final === "APPROVED" ? "package.approved" : final === "CHECK_FAILED" ? "package.rejected" : "package.held", {
    packageId, productId: pkg.productId, version: pkg.version.version, reason: reviewNote,
  });
  // La fiche suit : publiée si elle était soumise et que tout est bon, refusée si sa seule version l'est.
  const { autoReviewProduct } = await import("../review/product-review");
  await autoReviewProduct(pkg.productId, { aiClient: opts.aiClient }).catch((e) =>
    console.error(JSON.stringify({ level: "error", scope: "product-review", productId: pkg.productId, error: e instanceof Error ? e.message : String(e) })),
  );
  return final;
}

/** Worker : contrôles en attente ou interrompus. */
export async function runPendingPackageChecks(): Promise<number> {
  const pending = await db.modelPackage.findMany({
    where: { status: "CHECKING", OR: [{ checkStartedAt: null }, { checkStartedAt: { lt: new Date(Date.now() - STALE_MS) } }] },
    select: { id: true },
    take: 5,
  });
  let n = 0;
  for (const p of pending) if (await runPackageChecks(p.id)) n++;
  return n;
}
