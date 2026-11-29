import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import type { Nav } from "../App";
import type { RunUi } from "../../shared/ipc";
import { call, date, errorText, on } from "../lib";
import { Alert, Progress } from "../ui";
import { Chat } from "../Chat";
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

/** Exécution locale : conversation (llama.cpp) ou entrée/sortie générique (IA « web » en bac à sable). */
export function Run({ nav, packageId, title }: { nav: Nav; packageId: string; title: string }) {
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
        <Chat session={session} />
      )}
    </div>
  );
}

/** Modèle personnel (ajouté par l'utilisateur) : même interface, sans licence ni déchiffrement. */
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
        <Chat session={session} emptyText={t("Votre modèle, sur ce PC. Tous les réglages sont ouverts : bouton « Réglages ».", "Your model, on this PC. All settings are open: \"Settings\" button.")} />
      )}
    </div>
  );
}
