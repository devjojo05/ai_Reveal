import os from "node:os";
import type { Llama, LlamaChatSession, LlamaContext, LlamaContextSequence, LlamaJsonSchemaGrammar, LlamaModel } from "node-llama-cpp";
import type { Adjustable, GenerationParams, RunUi } from "../shared/ipc";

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

function promptFormat(model: LlamaModel): { before: string; after: string } | null {
  const meta = model.fileInfo.metadata as unknown as { aireveal?: { prompt?: { before?: unknown; after?: unknown } } };
  const p = meta.aireveal?.prompt;
  if (typeof p?.before !== "string" || typeof p.after !== "string") return null;
  return { before: p.before.slice(0, 200).replace(/[{}]/g, ""), after: p.after.slice(0, 200).replace(/[{}]/g, "") };
}

async function makeChat(model: LlamaModel, sequence: LlamaContextSequence, systemPrompt: string | undefined) {
  const { LlamaChatSession, TemplateChatWrapper } = await import("node-llama-cpp");
  const format = promptFormat(model);
  if (!format) return new LlamaChatSession({ contextSequence: sequence, systemPrompt });
  const chatWrapper = new TemplateChatWrapper({
    template: "{{history}}{{completion}}\n",
    historyTemplate: { system: "{{message}}\n\n", user: `${format.before}{{message}}${format.after}` as `${string}{{message}}${string}`, model: "{{message}}\n" },
  });
  const chat = new LlamaChatSession({ contextSequence: sequence, chatWrapper, systemPrompt: systemPrompt ?? "" });
  if (!systemPrompt) chat.setChatHistory([]);
  return chat;
}

export async function openLlama(sessionId: string, modelPath: string, config: LlamaConfig) {
  const l = await llama();
  const model = await l.loadModel({ modelPath });
  try {
    const context = await model.createContext({ contextSize: config.contextSize ? { max: config.contextSize } : undefined });
    const sequence = context.getSequence();
    const first = config.presets?.[0];
    const chat = await makeChat(model, sequence, first?.systemPrompt ?? config.systemPrompt);
    const grammar = config.jsonSchema ? ((await l.createGrammarForJsonSchema(config.jsonSchema as never)) as unknown as LlamaJsonSchemaGrammar<never>) : undefined;
    sessions.set(sessionId, { model, context, sequence, chat, grammar, abort: null, config, presetTemperature: first?.temperature });
    return { contextSize: context.contextSize, gpuLayers: model.gpuLayers };
  } catch (e) {
    await model.dispose();
    throw e;
  }
}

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

export async function promptLlama(sessionId: string, text: string, onToken: (t: string) => void, params: GenerationParams = {}): Promise<{ text: string; json?: unknown; stats?: { tokens: number; ms: number } }> {
  const s = sessions.get(sessionId);
  if (!s) throw new Error("session_closed");
  s.abort = new AbortController();
  const g = effective(s, params);
  if (promptFormat(s.model)) {
    const keep = s.chat.getChatHistory().filter((m) => m.type === "system");
    s.chat.setChatHistory(keep);
  }
  const t0 = Date.now();
  let tokens = 0;
  try {
    const answer = await s.chat.prompt(text, {
      temperature: g.temperature,
      topP: g.topP,
      topK: g.topK,
      minP: g.minP,
      maxTokens: g.maxTokens ?? s.context.contextSize,
      seed: g.seed,
      repeatPenalty: g.repeatPenalty ? { penalty: g.repeatPenalty } : undefined,
      customStopTriggers: s.config.stop?.length ? s.config.stop : undefined,
      grammar: s.grammar,
      signal: s.abort.signal,
      stopOnAbortSignal: true,
      onTextChunk: onToken,
      onToken: (list) => {
        tokens += list.length;
      },
    });
    const stats = { tokens, ms: Date.now() - t0 };
    if (s.grammar) {
      try {
        return { text: answer, json: s.grammar.parse(answer), stats };
      } catch {
        return { text: answer, stats };
      }
    }
    return { text: answer, stats };
  } finally {
    s.abort = null;
  }
}

export async function resetLlama(sessionId: string, opts: { presetId?: string; systemPrompt?: string }) {
  const s = sessions.get(sessionId);
  if (!s) throw new Error("session_closed");
  s.abort?.abort();
  const preset = opts.presetId ? s.config.presets?.find((p) => p.id === opts.presetId) : s.config.presets?.[0];
  if (opts.presetId && !preset) throw new Error("preset_unknown");
  const custom = opts.systemPrompt !== undefined && s.config.userAdjustable?.includes("systemPrompt") ? opts.systemPrompt.slice(0, 20_000) : undefined;
  s.chat.dispose({ disposeSequence: false });
  await s.sequence.clearHistory();
  s.chat = await makeChat(s.model, s.sequence, custom ?? preset?.systemPrompt ?? s.config.systemPrompt);
  s.presetTemperature = preset?.temperature;
  return { ok: true };
}

export function restoreLlama(sessionId: string, messages: { role: "user" | "assistant"; text: string }[]) {
  const s = sessions.get(sessionId);
  if (!s) throw new Error("session_closed");
  s.abort?.abort();
  const system = s.chat.getChatHistory().filter((m) => m.type === "system");
  s.chat.setChatHistory([...system, ...messages.map((m) => (m.role === "user" ? { type: "user" as const, text: m.text } : { type: "model" as const, response: [m.text] }))]);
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
