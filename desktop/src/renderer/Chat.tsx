import { useEffect, useRef, useState } from "react";
import { Copy, RefreshCw, RotateCcw, Send, SlidersHorizontal, Square } from "lucide-react";
import type { Adjustable, GenerationParams, RunOutput, RunUi } from "../shared/ipc";
import { call, copy, errorText, on } from "./lib";
import { useToast } from "./toast";
import { t } from "./i18n";
import { Alert, Button, Input, Select, Textarea } from "./ui";
import { Markdown } from "./markdown";

export interface ChatSession {
  sessionId: string;
  runtime: "LLAMA_CPP" | "WEB";
  io: { input: string; output: string };
  ui?: RunUi;
}

export type Message = { role: "user" | "assistant"; text?: string; output?: RunOutput; pending?: boolean; stats?: { tokens: number; ms: number } };

const LABELS = (): Record<Exclude<Adjustable, "systemPrompt">, { label: string; hint: string; min: number; max: number; step: number }> => ({
  temperature: { label: t("Température", "Temperature"), hint: t("Plus haut = plus créatif, plus bas = plus précis", "Higher = more creative, lower = more precise"), min: 0, max: 2, step: 0.05 },
  topP: { label: "Top P", hint: t("Diversité du vocabulaire", "Vocabulary diversity"), min: 0, max: 1, step: 0.01 },
  topK: { label: "Top K", hint: t("Nombre de mots envisagés à chaque étape", "Number of words considered at each step"), min: 1, max: 200, step: 1 },
  minP: { label: "Min P", hint: t("Écarte les mots improbables", "Discards unlikely words"), min: 0, max: 1, step: 0.01 },
  repeatPenalty: { label: t("Pénalité de répétition", "Repetition penalty"), hint: t("Évite les répétitions", "Avoids repetitions"), min: 1, max: 2, step: 0.01 },
  maxTokens: { label: t("Longueur maximale (jetons)", "Maximum length (tokens)"), hint: t("Longueur maximale d'une réponse", "Maximum length of an answer"), min: 16, max: 8192, step: 16 },
  seed: { label: t("Graine (reproductible)", "Seed (reproducible)"), hint: t("Même graine = même réponse", "Same seed = same answer"), min: 0, max: 2_147_483_647, step: 1 },
});

export function Chat({ session, emptyText, initial, onTurn, onNew }: { session: ChatSession; emptyText?: string; initial?: Message[]; onTurn?: (messages: Message[]) => void; onNew?: () => void }) {
  const ui = session.ui;
  const toast = useToast();
  const [messages, setMessages] = useState<Message[]>(initial ?? []);
  const stick = useRef(true);
  const [text, setText] = useState("");
  const [fileInput, setFileInput] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preset, setPreset] = useState(ui?.presets[0]?.id ?? "");
  const [params, setParams] = useState<GenerationParams>(() => Object.fromEntries(Object.entries(ui?.defaults ?? {}).filter(([k, v]) => k !== "systemPrompt" && v !== undefined)) as GenerationParams);
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const [customPrompt, setCustomPrompt] = useState(ui?.defaults.systemPrompt ?? "");
  const [showSettings, setShowSettings] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const labels = LABELS();
  const adjustable = (ui?.adjustable ?? []).filter((a): a is Exclude<Adjustable, "systemPrompt"> => a !== "systemPrompt");
  const canPrompt = ui?.adjustable.includes("systemPrompt") ?? false;

  useEffect(
    () =>
      on<{ sessionId: string; text: string }>("run:token", (t) => {
        if (t.sessionId !== session.sessionId) return;
        setMessages((m) => {
          const last = m[m.length - 1];
          if (!last || last.role !== "assistant" || !last.pending) return m;
          return [...m.slice(0, -1), { ...last, text: (last.text ?? "") + t.text }];
        });
      }),
    [session.sessionId],
  );

  useEffect(() => {
    if (stick.current) scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages]);

  const fileMode = session.runtime === "WEB" && (session.io.input === "image" || session.io.input === "audio");

  const send = async (override?: string, base?: Message[]) => {
    if (busy) return;
    const input = fileMode ? fileInput : (override ?? text).trim();
    if (!input) return;
    setBusy(true);
    setError(null);
    stick.current = true;
    const before = base ?? messages;
    setMessages([...before, { role: "user", text: fileMode ? t("(fichier)", "(file)") : input }, { role: "assistant", text: "", pending: true }]);
    if (!override) setText("");
    try {
      const out = await call<RunOutput>(
        "run:send",
        session.runtime === "LLAMA_CPP"
          ? { sessionId: session.sessionId, text: input, ...(touched.size ? { params: Object.fromEntries(adjustable.filter((k) => touched.has(k) && params[k] !== undefined).map((k) => [k, params[k]])) } : {}) }
          : { sessionId: session.sessionId, input: session.io.input === "messages" ? [{ role: "user", content: input }] : input },
      );
      setMessages((m) => {
        const next: Message[] = [...m.slice(0, -1), { role: "assistant", text: out.type === "text" ? out.text : out.type === "json" ? out.text : undefined, output: out.type === "text" ? undefined : out, stats: out.stats }];
        onTurn?.(next);
        return next;
      });
    } catch (e) {
      setMessages((m) => m.slice(0, -1));
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const regenerate = async () => {
    const lastUser = messages.map((m) => m.role).lastIndexOf("user");
    if (lastUser < 0 || busy) return;
    const prior = messages.slice(0, lastUser);
    const question = messages[lastUser]!.text ?? "";
    try {
      await call("run:history", { sessionId: session.sessionId, messages: prior.filter((m) => m.text !== undefined).map((m) => ({ role: m.role, text: m.text ?? "" })) });
    } catch (e) {
      return setError(errorText(e));
    }
    await send(question, prior);
  };

  const reset = async (presetId?: string) => {
    setError(null);
    try {
      await call("run:reset", { sessionId: session.sessionId, ...(presetId ? { presetId } : {}), ...(canPrompt && !presetId ? { systemPrompt: customPrompt } : {}) });
      setMessages([]);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const pickFile = (f: File | undefined) => {
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => setFileInput(String(reader.result));
    reader.readAsDataURL(f);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {session.runtime === "LLAMA_CPP" && (ui?.presets.length || adjustable.length || canPrompt) ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line-soft px-6 py-2">
          {ui && ui.presets.length > 1 && (
            <label className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">{t("Mode", "Mode")}</span>
              <Select
                className="h-8 text-xs"
                value={preset}
                disabled={busy}
                onChange={(e) => {
                  setPreset(e.target.value);
                  const t = ui.presets.find((p) => p.id === e.target.value)?.temperature;
                  if (!touched.has("temperature")) setParams((p) => ({ ...p, temperature: t }));
                  void reset(e.target.value);
                }}
              >
                {ui.presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </Select>
            </label>
          )}
          <span className="flex-1" />
          {(adjustable.length > 0 || canPrompt) && (
            <Button size="sm" variant={showSettings ? "outline" : "ghost"} onClick={() => setShowSettings((v) => !v)}>
              <SlidersHorizontal className="size-3.5" aria-hidden /> {t("Réglages", "Settings")}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={!messages.length}
            onClick={async () => {
              await copy(messages.map((m) => `${m.role === "user" ? t("**Vous**", "**You**") : t("**IA**", "**AI**")} : ${m.text ?? (m.output?.type === "json" ? JSON.stringify(m.output.data) : t("(fichier)", "(file)"))}`).join("\n\n"));
              toast(t("Conversation copiée (format Markdown).", "Conversation copied (Markdown)."), "success");
            }}
          >
            <Copy className="size-3.5" aria-hidden /> {t("Copier la conversation", "Copy conversation")}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => (onNew ? onNew() : void reset(preset || undefined))}>
            <RotateCcw className="size-3.5" aria-hidden /> {t("Nouvelle conversation", "New conversation")}
          </Button>
        </div>
      ) : null}
      {showSettings && (
        <div className="grid shrink-0 grid-cols-1 gap-3 border-b border-line-soft px-6 py-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
          {adjustable.map((k) => (
            <label key={k} className="flex flex-col gap-1">
              <span className="flex justify-between" title={labels[k].hint}><span className="font-medium">{labels[k].label}</span><span className="tabular-nums text-muted-foreground">{params[k] ?? "auto"}</span></span>
              {k === "seed" || k === "maxTokens" ? (
                <Input type="number" className="h-8 text-xs" min={labels[k].min} max={labels[k].max} step={labels[k].step} value={params[k] ?? ""} onChange={(e) => { setTouched((t) => new Set(t).add(k)); setParams((p) => ({ ...p, [k]: e.target.value === "" ? undefined : Number(e.target.value) })); }} />
              ) : (
                <input type="range" className="accent-foreground" min={labels[k].min} max={labels[k].max} step={labels[k].step} value={params[k] ?? labels[k].min} onChange={(e) => { setTouched((t) => new Set(t).add(k)); setParams((p) => ({ ...p, [k]: Number(e.target.value) })); }} />
              )}
            </label>
          ))}
          {canPrompt && (
            <label className="col-span-full flex flex-col gap-1">
              <span className="font-medium">{t("Instructions (prompt système), appliquées à la prochaine conversation", "Instructions (system prompt), applied to the next conversation")}</span>
              <Textarea className="min-h-16 text-xs" value={customPrompt} onChange={(e) => setCustomPrompt(e.target.value)} />
              <span><Button size="sm" variant="outline" onClick={() => void reset()}>{t("Appliquer et recommencer", "Apply and restart")}</Button></span>
            </label>
          )}
        </div>
      )}
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-6 py-6"
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-4">
          {messages.length === 0 && (
            <div className="py-10 text-center">
              <p className="text-sm text-muted-foreground">{emptyText ?? t("Tout s'exécute sur ce PC. Rien n'est envoyé au serveur.", "Everything runs on this PC. Nothing is sent to the server.")}</p>
              {ui && ui.starters.length > 0 && !fileMode && (
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  {ui.starters.map((s) => (
                    <button key={s} disabled={busy} onClick={() => void send(s)} className="border border-foreground px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-40">
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {messages.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="selectable msg-in max-w-[80%] self-end whitespace-pre-wrap bg-foreground px-4 py-3 text-sm text-background">{m.text}</div>
            ) : (
              <div key={i} className="group flex max-w-[85%] flex-col items-start gap-1 self-start">
                <div className={`selectable msg-in border border-foreground px-4 py-3 text-sm leading-relaxed ${m.pending ? "caret whitespace-pre-wrap" : ""}`}>
                  {m.pending || m.output?.type === "json" ? m.text && m.output?.type !== "json" ? m.text : null : m.text ? <Markdown text={m.text} /> : null}
                  {m.output?.type === "image" && m.output.dataUrl && <img src={m.output.dataUrl} alt="" className="max-h-96 border border-foreground" />}
                  {m.output?.type === "audio" && m.output.dataUrl && <audio controls src={m.output.dataUrl} />}
                  {m.output?.type === "json" && <pre className="overflow-x-auto font-mono text-xs">{JSON.stringify(m.output.data, null, 2)}</pre>}
                </div>
                {!m.pending && (m.text || m.output?.type === "json") && (
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <button
                      className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100 hover:text-foreground"
                      onClick={async () => {
                        await copy(m.output?.type === "json" ? JSON.stringify(m.output.data, null, 2) : (m.text ?? ""));
                        toast(t("Réponse copiée.", "Answer copied."), "success");
                      }}
                    >
                      <Copy className="size-3" aria-hidden /> {t("Copier", "Copy")}
                    </button>
                    {i === messages.length - 1 && session.runtime === "LLAMA_CPP" && (
                      <button className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100 hover:text-foreground" disabled={busy} onClick={() => void regenerate()}>
                        <RefreshCw className="size-3" aria-hidden /> {t("Régénérer", "Regenerate")}
                      </button>
                    )}
                    {m.stats && m.stats.tokens > 0 && (
                      <span className="tabular-nums opacity-70">
                        {m.stats.tokens} {t("jetons", "tokens")} · {Math.round(m.stats.tokens / Math.max(0.001, m.stats.ms / 1000))} {t("jetons/s", "tokens/s")}
                      </span>
                    )}
                  </div>
                )}
              </div>
            ),
          )}
        </div>
      </div>
      <div className="shrink-0 border-t border-foreground p-4">
        {error && (
          <div className="mx-auto mb-3 max-w-3xl">
            <Alert tone="danger">{error}</Alert>
          </div>
        )}
        <div className="mx-auto flex max-w-3xl items-end gap-3">
          {fileMode ? (
            <input type="file" accept={session.io.input === "image" ? "image/*" : "audio/*"} onChange={(e) => pickFile(e.target.files?.[0])} className="flex-1 text-sm" />
          ) : (
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder={t("Votre message (Entrée pour envoyer, Maj+Entrée pour aller à la ligne)", "Your message (Enter to send, Shift+Enter for a new line)")}
              className="max-h-48 min-h-12 flex-1 resize-none"
            />
          )}
          {busy && session.runtime === "LLAMA_CPP" ? (
            <Button variant="outline" onClick={() => call("run:stop", { sessionId: session.sessionId })}>
              <Square className="size-4" aria-hidden /> {t("Arrêter", "Stop")}
            </Button>
          ) : (
            <Button onClick={() => void send()} disabled={busy}>
              <Send className="size-4" aria-hidden /> {t("Envoyer", "Send")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
