import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, MessageSquarePlus, Trash2 } from "lucide-react";
import type { Nav } from "../App";
import type { RunUi } from "../../shared/ipc";
import { call, date, errorText, on } from "../lib";
import { Alert, Progress } from "../ui";
import { Chat, type ChatSession, type Message } from "../Chat";
import { t } from "../i18n";

interface Started {
  sessionId: string;
  runtime: "LLAMA_CPP" | "WEB";
  io: { input: string; output: string };
  info: { contextSize: number; gpuLayers: number } | null;
  ui: RunUi;
  licenceValidUntil: string;
}

const PHASES = (): Record<string, string> => ({ licence: t("Vérification de la licence…", "Checking the licence…"), decrypt: t("Déchiffrement du modèle…", "Decrypting the model…"), load: t("Chargement du modèle…", "Loading the model…"), ready: t("Prêt", "Ready") });

interface Summary { id: string; title: string; updatedAt: string; count: number }

const freshConversation = (): { id: string; createdAt: string; messages: Message[] } => ({ id: crypto.randomUUID(), createdAt: new Date().toISOString(), messages: [] as Message[] });

function HistoryChat({ session, storeKey, emptyText, enabled }: { session: ChatSession; storeKey: string; emptyText?: string; enabled: boolean }) {
  const [list, setList] = useState<Summary[]>([]);
  const [current, setCurrent] = useState(freshConversation);
  const [mount, setMount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => call<Summary[]>("chat:list", { key: storeKey }).then(setList, () => undefined), [storeKey]);
  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh]);

  const persist = async (messages: Message[]) => {
    if (!enabled) return;
    const plain = messages.filter((m) => m.text !== undefined && !m.pending).map((m) => ({ role: m.role, text: m.text ?? "" }));
    if (!plain.length) return;
    const title = plain.find((m) => m.role === "user")?.text.slice(0, 80) ?? t("Conversation", "Conversation");
    await call("chat:save", { key: storeKey, conversation: { id: current.id, title, createdAt: current.createdAt, updatedAt: new Date().toISOString(), messages: plain } }).catch(() => undefined);
    void refresh();
  };

  const startNew = async () => {
    setError(null);
    try {
      await call("run:reset", { sessionId: session.sessionId });
    } catch (e) {
      return setError(errorText(e));
    }
    setCurrent(freshConversation());
    setMount((n) => n + 1);
  };

  const open = async (id: string) => {
    setError(null);
    try {
      const c = await call<{ id: string; createdAt: string; messages: { role: "user" | "assistant"; text: string }[] } | null>("chat:get", { key: storeKey, id });
      if (!c) return;
      await call("run:history", { sessionId: session.sessionId, messages: c.messages });
      setCurrent({ id: c.id, createdAt: c.createdAt, messages: c.messages });
      setMount((n) => n + 1);
    } catch (e) {
      setError(errorText(e));
    }
  };

  if (!enabled) return <Chat session={session} emptyText={emptyText} />;
  return (
    <div className="flex min-h-0 flex-1">
      <aside className="flex w-60 shrink-0 flex-col border-r border-line-soft">
        <div className="p-3">
          <button onClick={() => void startNew()} className="flex h-9 w-full items-center gap-2 border border-foreground px-3 text-sm hover:bg-muted">
            <MessageSquarePlus className="size-4" aria-hidden /> {t("Nouvelle conversation", "New conversation")}
          </button>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {list.length === 0 && <li className="px-2 py-3 text-xs text-muted-foreground">{t("Vos conversations s'enregistrent ici, sur ce PC uniquement.", "Your conversations are saved here, on this PC only.")}</li>}
          {list.map((c) => (
            <li key={c.id} className={`group flex items-center gap-1 ${c.id === current.id ? "bg-muted" : ""}`}>
              <button className="min-w-0 flex-1 px-2 py-2 text-left" onClick={() => void open(c.id)}>
                <span className="block truncate text-sm">{c.title}</span>
                <span className="block text-xs text-muted-foreground">{date(c.updatedAt)}</span>
              </button>
              <button
                title={t("Supprimer", "Delete")}
                className="px-2 opacity-0 transition group-hover:opacity-100"
                onClick={async () => {
                  if (!window.confirm(t("Supprimer cette conversation ?", "Delete this conversation?"))) return;
                  await call("chat:delete", { key: storeKey, id: c.id });
                  if (c.id === current.id) await startNew();
                  void refresh();
                }}
              >
                <Trash2 className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        {error && <div className="p-3"><Alert tone="danger">{error}</Alert></div>}
        <Chat key={mount} session={session} emptyText={emptyText} initial={current.messages} onTurn={(m) => void persist(m)} onNew={() => void startNew()} />
      </div>
    </div>
  );
}

export function Run({ nav, packageId, title, productId }: { nav: Nav; packageId: string; title: string; productId?: string }) {
  const [session, setSession] = useState<Started | null>(null);
  const [phase, setPhase] = useState<{ phase: string; done?: number; total?: number; message?: string }>({ phase: "licence" });
  const [error, setError] = useState<string | null>(null);
  const sessionRef = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    const offStatus = on<{ packageId: string; phase: string; done?: number; total?: number; message?: string }>("run:status", (s) => s.packageId === packageId && setPhase(s));
    call<Started>("run:start", { packageId }).then(
      (s) => {
        if (!alive) return void call("run:close", { sessionId: s.sessionId });
        sessionRef.current = s.sessionId;
        setSession(s);
      },
      (e) => setError(errorText(e)),
    );
    return () => {
      alive = false;
      offStatus();
      if (sessionRef.current) void call("run:close", { sessionId: sessionRef.current });
    };
  }, [packageId]);

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-foreground px-6">
        <div className="flex min-w-0 items-center gap-3">
          <button onClick={() => nav.go({ name: "library" })} className="text-muted-foreground hover:text-foreground" title={t("Bibliothèque", "Library")}>
            <ArrowLeft className="size-5" aria-hidden />
          </button>
          <h1 className="truncate font-semibold">{title}</h1>
        </div>
        {session && (
          <p className="shrink-0 text-xs text-muted-foreground">
            {session.runtime === "LLAMA_CPP" ? `llama.cpp · ${nav.info.gpu?.backend ?? "cpu"}${session.info ? ` · ${t("contexte", "context")} ${session.info.contextSize}` : ""}` : t("bac à sable · hors ligne", "sandbox · offline")} · {t("licence jusqu'au", "licence until")} {date(session.licenceValidUntil)}
          </p>
        )}
      </header>

      {!session ? (
        <div className="flex flex-1 items-center justify-center p-10">
          <div className="w-full max-w-md">
            {error ? (
              <Alert tone="danger">{error}</Alert>
            ) : (
              <>
                <p className="mb-3 text-sm">{phase.message ?? PHASES()[phase.phase] ?? phase.phase}</p>
                <Progress value={phase.phase === "decrypt" && phase.total ? (phase.done ?? 0) / phase.total : phase.phase === "load" ? 0.95 : 0.05} />
              </>
            )}
          </div>
        </div>
      ) : (
        <HistoryChat session={session} storeKey={`p-${productId ?? packageId}`} enabled={nav.info.saveChats} />
      )}
    </div>
  );
}

export function RunPersonal({ nav, id, title }: { nav: Nav; id: string; title: string }) {
  const [session, setSession] = useState<(Omit<Started, "licenceValidUntil">) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sessionRef = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    call<Omit<Started, "licenceValidUntil">>("personal:start", { id }).then(
      (s) => {
        if (!alive) return void call("run:close", { sessionId: s.sessionId });
        sessionRef.current = s.sessionId;
        setSession(s);
      },
      (e) => setError(errorText(e)),
    );
    return () => {
      alive = false;
      if (sessionRef.current) void call("run:close", { sessionId: sessionRef.current });
    };
  }, [id]);

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-foreground px-6">
        <div className="flex min-w-0 items-center gap-3">
          <button onClick={() => nav.go({ name: "library" })} className="text-muted-foreground hover:text-foreground" title={t("Bibliothèque", "Library")}>
            <ArrowLeft className="size-5" aria-hidden />
          </button>
          <h1 className="truncate font-semibold">{title}</h1>
          <span className="border border-dashed border-foreground px-2 py-0.5 text-xs">{t("Modèle personnel · non vérifié", "Personal model · not verified")}</span>
        </div>
        {session?.info && <p className="shrink-0 text-xs text-muted-foreground">llama.cpp · {nav.info.gpu?.backend ?? "cpu"} · {t("contexte", "context")} {session.info.contextSize}</p>}
      </header>
      {!session ? (
        <div className="flex flex-1 items-center justify-center p-10">
          <div className="w-full max-w-md">{error ? <Alert tone="danger">{error}</Alert> : <><p className="mb-3 text-sm">{t("Chargement du modèle…", "Loading the model…")}</p><Progress value={0.6} /></>}</div>
        </div>
      ) : (
        <HistoryChat session={session} storeKey={`m-${id}`} enabled={nav.info.saveChats} emptyText={t("Votre modèle, sur ce PC. Tous les réglages sont ouverts : bouton « Réglages ».", "Your model, on this PC. All settings are open: \"Settings\" button.")} />
      )}
    </div>
  );
}
