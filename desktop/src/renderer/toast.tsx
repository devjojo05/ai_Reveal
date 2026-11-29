import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { CheckCircle2, Info, TriangleAlert, X } from "lucide-react";
import { t as tr } from "./i18n";

/** Notifications discrètes (bas de l'écran), noir et blanc, fermées automatiquement. */

type Tone = "info" | "success" | "warning";
interface Toast { id: number; tone: Tone; text: string }

const Ctx = createContext<(text: string, tone?: Tone) => void>(() => undefined);
export const useToast = () => useContext(Ctx);

let seq = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Tone = "info") => {
    const id = ++seq;
    setList((l) => [...l.slice(-3), { id, tone, text }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), 5000);
  }, []);
  const Icon = { info: Info, success: CheckCircle2, warning: TriangleAlert };
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-5 right-5 z-50 flex w-96 flex-col gap-2" aria-live="polite">
        {list.map((t) => {
          const I = Icon[t.tone];
          return (
            <div key={t.id} className={`toast-in pointer-events-auto flex items-start gap-3 bg-background px-4 py-3 text-sm shadow-[4px_4px_0_var(--foreground)] ${t.tone === "warning" ? "border-2 border-foreground" : "border border-foreground"}`}>
              <I className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span className="flex-1 leading-relaxed">{t.text}</span>
              <button onClick={() => setList((l) => l.filter((x) => x.id !== t.id))} className="text-muted-foreground hover:text-foreground" title={tr("Fermer", "Close")}>
                <X className="size-4" aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
    </Ctx.Provider>
  );
}
