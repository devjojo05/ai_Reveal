import os from "node:os";
import type { Llama, LlamaChatSession, LlamaContext, LlamaContextSequence, LlamaJsonSchemaGrammar, LlamaModel } from "node-llama-cpp";
import type { Adjustable, GenerationParams, RunUi } from "../shared/ipc";

/**
 * Moteur intégré llama.cpp (node-llama-cpp) : modèles texte GGUF, accélération GPU automatique
 * (Vulkan) ou processeur. Une session de conversation par IA ouverte, avec les réglages du
 * développeur (génération, préréglages, sortie JSON imposée) et ceux que l'utilisateur peut changer.
 */

let llamaPromise: Promise<Llama> | null = null;

async function llama(): Promise<Llama> {
  llamaPromise ??= import("node-llama-cpp").then((m) => m.getLlama({ gpu: "auto", build: "never", logLevel: m.LlamaLogLevel.error }));
  return llamaPromise;
}

let gpuCache: { backend: string; vramGb: number | null; devices: string[] } | null = null;
export async function gpuInfo() {
  if (gpuCache) return gpuCache;
  try {
    const l = await llama();
    const vram = l.gpu ? await l.getVramState() : null;
    gpuCache = { backend: l.gpu || "cpu", vramGb: vram ? Math.round((vram.total / 2 ** 30) * 10) / 10 : null, devices: l.gpu ? await l.getGpuDeviceNames() : [] };
  } catch {
    gpuCache = { backend: "indisponible", vramGb: null, devices: [] };
  }
  return gpuCache;
}

export const ramGb = () => Math.round((os.totalmem() / 2 ** 30) * 10) / 10;

/** Configuration signée d'un paquet llama.cpp (ou du formulaire de publication pour l'essai). */
export interface LlamaConfig extends GenerationParams {
  contextSize?: number;
  systemPrompt?: string;
  stop?: string[];
  userAdjustable?: Adjustable[];
  presets?: { id: string; label: string; systemPrompt: string; temperature?: number }[];
  starters?: string[];
  jsonSchema?: Record<string, unknown>;
}

interface Open {
  model: LlamaModel;
  context: LlamaContext;
  sequence: LlamaContextSequence;
  chat: LlamaChatSession;
  grammar: LlamaJsonSchemaGrammar<never> | undefined;
  abort: AbortController | null;
  config: LlamaConfig;
  /** Température du préréglage choisi (prioritaire sur celle du paquet). */
  presetTemperature?: number;
}
const sessions = new Map<string, Open>();

export function runUi(config: LlamaConfig): RunUi {
  return {
    starters: config.starters ?? [],
    presets: (config.presets ?? []).map((p) => ({ id: p.id, label: p.label, temperature: p.temperature ?? config.temperature })),
    adjustable: config.userAdjustable ?? [],
    defaults: {
      temperature: config.presets?.[0]?.temperature ?? config.temperature, topP: config.topP, topK: config.topK, minP: config.minP,
      repeatPenalty: config.repeatPenalty, maxTokens: config.maxTokens, seed: config.seed,
      ...(config.userAdjustable?.includes("systemPrompt") ? { systemPrompt: config.presets?.[0]?.systemPrompt ?? config.systemPrompt } : {}),
    },
    json: Boolean(config.jsonSchema),
  };
}

export async function openLlama(sessionId: string, modelPath: string, config: LlamaConfig) {
  const { LlamaChatSession } = await import("node-llama-cpp");
  const l = await llama();
  const model = await l.loadModel({ modelPath });
  try {
    const context = await model.createContext({ contextSize: config.contextSize ? { max: config.contextSize } : undefined });
    const sequence = context.getSequence();
    const first = config.presets?.[0];
    const chat = new LlamaChatSession({ contextSequence: sequence, systemPrompt: first?.systemPrompt ?? config.systemPrompt });
    const grammar = config.jsonSchema ? ((await l.createGrammarForJsonSchema(config.jsonSchema as never)) as unknown as LlamaJsonSchemaGrammar<never>) : undefined;
    sessions.set(sessionId, { model, context, sequence, chat, grammar, abort: null, config, presetTemperature: first?.temperature });
    return { contextSize: context.contextSize, gpuLayers: model.gpuLayers };
  } catch (e) {
    await model.dispose();
    throw e;
  }
}

/** Réglages effectifs : ceux de l'utilisateur seulement s'ils sont autorisés par le développeur. */
function effective(s: Open, params: GenerationParams) {
  const allowed = new Set(s.config.userAdjustable ?? []);
  const pick = <K extends keyof GenerationParams>(k: K) => (allowed.has(k) && params[k] !== undefined ? params[k] : undefined);
  return {
    temperature: pick("temperature") ?? s.presetTemperature ?? s.config.temperature,
    topP: pick("topP") ?? s.config.topP,
    topK: pick("topK") ?? s.config.topK,
    minP: pick("minP") ?? s.config.minP,
    maxTokens: pick("maxTokens") ?? s.config.maxTokens,
    seed: pick("seed") ?? s.config.seed,
    repeatPenalty: pick("repeatPenalty") ?? s.config.repeatPenalty,
  };
}

export async function promptLlama(sessionId: string, text: string, onToken: (t: string) => void, params: GenerationParams = {}): Promise<{ text: string; json?: unknown }> {
  const s = sessions.get(sessionId);
  if (!s) throw new Error("session_closed");
  s.abort = new AbortController();
  const g = effective(s, params);
  try {
    const answer = await s.chat.prompt(text, {
      temperature: g.temperature,
      topP: g.topP,
      topK: g.topK,
      minP: g.minP,
      // Sans limite déclarée : au plus la taille du contexte (un modèle sans jeton de fin ne tourne pas sans fin).
      maxTokens: g.maxTokens ?? s.context.contextSize,
      seed: g.seed,
      repeatPenalty: g.repeatPenalty ? { penalty: g.repeatPenalty } : undefined,
      customStopTriggers: s.config.stop?.length ? s.config.stop : undefined,
      grammar: s.grammar,
      signal: s.abort.signal,
      stopOnAbortSignal: true,
      onTextChunk: onToken,
    });
    if (s.grammar) {
      try {
        return { text: answer, json: s.grammar.parse(answer) };
      } catch {
        return { text: answer };
      }
    }
    return { text: answer };
  } finally {
    s.abort = null;
  }
}

/**
 * Nouvelle conversation : avec un autre préréglage, ou le prompt système de l'utilisateur
 * (seulement si le développeur l'autorise).
 */
export async function resetLlama(sessionId: string, opts: { presetId?: string; systemPrompt?: string }) {
  const { LlamaChatSession } = await import("node-llama-cpp");
  const s = sessions.get(sessionId);
  if (!s) throw new Error("session_closed");
  s.abort?.abort();
  const preset = opts.presetId ? s.config.presets?.find((p) => p.id === opts.presetId) : s.config.presets?.[0];
  if (opts.presetId && !preset) throw new Error("preset_unknown");
  const custom = opts.systemPrompt !== undefined && s.config.userAdjustable?.includes("systemPrompt") ? opts.systemPrompt.slice(0, 20_000) : undefined;
  s.chat.dispose({ disposeSequence: false });
  await s.sequence.clearHistory();
  s.chat = new LlamaChatSession({ contextSequence: s.sequence, systemPrompt: custom ?? preset?.systemPrompt ?? s.config.systemPrompt });
  s.presetTemperature = preset?.temperature;
  return { ok: true };
}

export function stopLlama(sessionId: string) {
  sessions.get(sessionId)?.abort?.abort();
}

export async function closeLlama(sessionId: string) {
  const s = sessions.get(sessionId);
  if (!s) return;
  sessions.delete(sessionId);
  s.abort?.abort();
  await s.context.dispose();
  await s.model.dispose();
}

export async function closeAllLlama() {
  for (const id of [...sessions.keys()]) await closeLlama(id);
}
