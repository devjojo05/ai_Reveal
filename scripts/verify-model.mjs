// Vérification approfondie d'un modèle GGUF, exécutée dans un processus séparé (lancé par
// src/server/packages/model-verify.ts) : un fichier malformé qui ferait planter llama.cpp ne fait
// tomber que ce processus, jamais le serveur. Le processus ne reçoit aucun secret (environnement
// réduit) et il est arrêté s'il dépasse son délai.
//
// Entrée (stdin, JSON) : { modelPath, contextSize?, systemPrompt?, prompt, jsonSchema?, maxLoadBytes, timeoutMs }
// Sortie (stdout) : une ligne « @@RESULT {…} » avec les contrôles et les mesures.
//
// Étapes : métadonnées GGUF → estimation des ressources → chargement réel avec validation de chaque
// tenseur (checkTensors) → aller-retour du tokeniseur → vraie génération de texte (et respect du
// schéma JSON s'il est déclaré).

import os from "node:os";
import { stat } from "node:fs/promises";

const GiB = 2 ** 30;
const checks = [];
const info = {};
/** Derniers messages d'erreur de llama.cpp : la raison précise d'un refus (tenseur invalide…). */
const logs = [];
const lastLog = () => logs.filter((l) => !/^\s*$/.test(l)).slice(-2).join(" ; ").slice(0, 300);
const add = (name, status, detail, extra = {}) => checks.push({ name, status, detail, ...extra });
const round1 = (n) => Math.ceil(n * 10) / 10;

function finish(code = 0) {
  process.stdout.write(`\n@@RESULT ${JSON.stringify({ checks, info })}\n`);
  process.exit(code);
}

async function readStdin() {
  let s = "";
  for await (const chunk of process.stdin) s += chunk;
  return JSON.parse(s);
}

/** Texte lisible : pas de caractère de remplacement ni de caractère de contrôle en quantité. */
function readable(text) {
  const chars = [...text];
  if (!chars.length) return 0;
  const bad = chars.filter((c) => c === "�" || (/\p{Cc}/u.test(c) && c !== "\n" && c !== "\t" && c !== "\r")).length;
  return 1 - bad / chars.length;
}

async function main() {
  const req = await readStdin();
  const size = (await stat(req.modelPath)).size;
  const llamaCpp = await import("node-llama-cpp");
  const { getLlama, readGgufFileInfo, GgufInsights, LlamaChatSession, LlamaLogLevel } = llamaCpp;

  // 1. Métadonnées (lecteur de node-llama-cpp, en plus de celui de la plateforme).
  let fileInfo;
  try {
    fileInfo = await readGgufFileInfo(req.modelPath, { readTensorInfo: true, logWarnings: false });
  } catch (e) {
    add("model:metadata", "failed", `métadonnées GGUF illisibles par llama.cpp (${String(e?.message ?? e).slice(0, 200)})`);
    return finish();
  }
  const md = fileInfo.metadata ?? {};
  const arch = md.general?.architecture;
  const archMd = arch ? md[arch] ?? {} : {};
  info.architecture = arch ?? null;
  info.name = md.general?.name ?? null;
  info.license = md.general?.license ?? null;
  info.baseModel = md.general?.base_model?.[0]?.name ?? md.general?.base_model?.["0"]?.name ?? null;
  info.languages = Array.isArray(md.general?.languages) ? md.general.languages.slice(0, 20) : null;
  info.hasChatTemplate = typeof md.tokenizer?.chat_template === "string" && md.tokenizer.chat_template.length > 0;
  info.trainContextSize = typeof archMd.context_length === "number" ? archMd.context_length : null;
  info.tensorCount = fileInfo.tensorCount != null ? Number(fileInfo.tensorCount) : null;
  info.sizeBytes = size;
  add("model:metadata", "ok", `${arch ?? "architecture inconnue"}${info.name ? ` · ${info.name}` : ""} · ${info.tensorCount ?? "?"} tenseurs${info.license ? ` · licence déclarée ${info.license}` : ""}`);

  // 2. Moteur (le même que l'app de bureau).
  let llama;
  try {
    llama = await getLlama({
      gpu: process.env.REVIEW_GPU === "off" ? false : "auto",
      build: "never",
      logLevel: LlamaLogLevel.error,
      logger: (_level, message) => {
        logs.push(String(message).trim());
        if (logs.length > 20) logs.shift();
        process.stderr.write(`${message}\n`);
      },
    });
  } catch (e) {
    add("model:engine", "skipped", `Configuration requise : moteur llama.cpp indisponible sur le serveur (${String(e?.message ?? e).slice(0, 160)})`, { hold: true });
    return finish();
  }
  info.backend = llama.gpu || "cpu";

  // 3. Ressources nécessaires (calcul de llama.cpp) : sert à conseiller la bonne variante sur chaque PC.
  let insights;
  try {
    insights = await GgufInsights.from(fileInfo, llama);
    const ctx = Math.min(req.contextSize ?? 4096, insights.trainContextSize ?? 4096);
    const full = await insights.estimateModelResourceRequirementsV2({ gpuLayers: insights.totalLayers });
    const fullCtx = await insights.estimateContextResourceRequirementsV2({ contextSize: ctx, modelGpuLayers: insights.totalLayers });
    const cpu = await insights.estimateModelResourceRequirementsV2({ gpuLayers: 0 });
    const cpuCtx = await insights.estimateContextResourceRequirementsV2({ contextSize: ctx, modelGpuLayers: 0 });
    info.layers = insights.totalLayers;
    info.estimatedContext = ctx;
    info.minVramGb = round1((full.gpuVram + fullCtx.gpuVram) / GiB);
    info.minRamGb = round1((cpu.cpuRam + cpuCtx.cpuRam) / GiB);
    add("model:resources", "ok", `processeur seul : ${info.minRamGb} Go de mémoire ; carte graphique (toutes les couches) : ${info.minVramGb} Go de VRAM, pour ${ctx} jetons de contexte`);
  } catch (e) {
    add("model:resources", "warning", `estimation des ressources impossible (${String(e?.message ?? e).slice(0, 160)})`);
  }

  // 4. Chargement réel, avec validation des valeurs de chaque tenseur.
  if (size > req.maxLoadBytes) {
    add("model:load", "skipped", `modèle de ${(size / GiB).toFixed(1)} Go, au-delà de la limite de chargement du serveur (${(req.maxLoadBytes / GiB).toFixed(0)} Go, réglage review.max_load_gb)`, { hold: true });
    return finish();
  }
  const needed = (info.minRamGb ?? size / GiB) * GiB;
  if (!llama.gpu && os.freemem() < needed * 0.9 && os.totalmem() < needed * 1.2) {
    add("model:load", "skipped", `mémoire insuffisante sur le serveur pour charger ce modèle (${(needed / GiB).toFixed(1)} Go nécessaires)`, { hold: true });
    return finish();
  }
  let model;
  const t0 = performance.now();
  try {
    model = await llama.loadModel({ modelPath: req.modelPath, checkTensors: true, useMmap: true });
  } catch (e) {
    const why = lastLog();
    add("model:load", "failed", `llama.cpp refuse ce modèle (${String(e?.message ?? e).slice(0, 120)}${why ? ` : ${why}` : ""})`);
    return finish();
  }
  info.loadSeconds = Math.round((performance.now() - t0) / 100) / 10;
  info.gpuLayers = model.gpuLayers;
  info.typeDescription = model.typeDescription;
  info.vocabularyType = model.vocabularyType ?? null;
  add("model:load", "ok", `chargé et tenseurs validés en ${info.loadSeconds} s (${model.typeDescription}, ${info.backend === "cpu" ? "processeur" : `${info.backend}, ${model.gpuLayers} couches sur la carte graphique`})`);

  // 5. Tokeniseur : un texte simple doit se retrouver à l'identique.
  const ascii = "Hello world, this is a test 123.";
  const unicode = "Bonjour ! Ça va ? L'été, à 20 °C — très bien.";
  try {
    const a = model.detokenize(model.tokenize(ascii));
    const u = model.detokenize(model.tokenize(unicode));
    if (a.trim() !== ascii) add("model:tokenizer", "failed", "le tokeniseur ne restitue pas un texte simple à l'identique");
    else if (u.trim() !== unicode) add("model:tokenizer", "warning", "texte accentué restitué avec des différences (normalisation du tokeniseur)");
    else add("model:tokenizer", "ok", `aller-retour exact (${model.tokenize(unicode).length} jetons pour la phrase de test${model.tokens?.eos == null ? ", aucun jeton de fin déclaré" : ""})`);
    if (model.tokens?.eos == null && model.tokens?.eot == null) add("model:eos", "warning", "aucun jeton de fin : les réponses risquent de ne s'arrêter qu'à la limite de longueur");
  } catch (e) {
    add("model:tokenizer", "failed", `tokeniseur inutilisable (${String(e?.message ?? e).slice(0, 200)})`);
  }

  // 6. Génération réelle, avec le prompt système du développeur.
  let context;
  try {
    context = await model.createContext({ contextSize: Math.min(2048, model.trainContextSize || 2048), sequences: 1 });
    const session = new LlamaChatSession({ contextSequence: context.getSequence(), systemPrompt: req.systemPrompt || undefined });
    info.chatWrapper = session.chatWrapper?.wrapperName ?? null;
    if (!info.hasChatTemplate) add("model:chat_template", "warning", `aucun modèle de conversation dans le fichier : format générique utilisé (${info.chatWrapper ?? "?"})`);
    else add("model:chat_template", "ok", `modèle de conversation reconnu (${info.chatWrapper ?? "?"})`);
    let grammar;
    if (req.jsonSchema) {
      try {
        grammar = await llama.createGrammarForJsonSchema(req.jsonSchema);
      } catch (e) {
        add("model:json_schema", "failed", `schéma JSON non pris en charge par le moteur (${String(e?.message ?? e).slice(0, 200)})`);
      }
    }
    let produced = 0;
    const g0 = performance.now();
    const r = await session.promptWithMeta(req.prompt, {
      maxTokens: grammar ? 512 : 48,
      temperature: 0,
      seed: 1,
      grammar,
      onToken: (t) => (produced += t.length),
      signal: AbortSignal.timeout(Math.max(30_000, Math.min(req.timeoutMs ?? 300_000, 600_000) / 2)),
      stopOnAbortSignal: true,
    });
    const text = r.responseText;
    const seconds = (performance.now() - g0) / 1000;
    info.tokensPerSecond = seconds > 0 ? Math.round((produced / seconds) * 10) / 10 : null;
    info.sample = text.slice(0, 600);
    info.stopReason = r.stopReason;
    const quality = readable(text);
    if (r.stopReason === "abort") add("model:generate", "skipped", "génération trop lente sur ce serveur pour être évaluée dans le délai", { hold: true });
    else if (!text.trim()) add("model:generate", "failed", "le modèle ne produit aucun texte");
    else if (quality < 0.8) add("model:generate", "failed", "le texte produit est illisible (caractères invalides)");
    else add("model:generate", "ok", `${produced} jetons générés (${info.tokensPerSecond ?? "?"} jetons/s sur le serveur)`);
    if (grammar && text.trim() && r.stopReason !== "abort") {
      try {
        grammar.parse(text);
        add("model:json_schema", "ok", "sortie JSON conforme au schéma déclaré");
      } catch (e) {
        // Réponse coupée par la limite de longueur du test : pas une erreur du modèle.
        if (r.stopReason === "maxTokens") add("model:json_schema", "warning", "sortie JSON plus longue que la limite du test : conformité non vérifiable jusqu'au bout");
        else add("model:json_schema", "failed", `sortie non conforme au schéma JSON (${String(e?.message ?? e).slice(0, 160)})`);
      }
    }
  } catch (e) {
    add("model:generate", "failed", `génération impossible (${String(e?.message ?? e).slice(0, 240)})`);
  } finally {
    await context?.dispose().catch(() => undefined);
    await model.dispose().catch(() => undefined);
    await llama.dispose().catch(() => undefined);
  }
  finish();
}

main().catch((e) => {
  add("model:verify", "failed", `vérification interrompue (${String(e?.message ?? e).slice(0, 240)})`);
  finish(1);
});
