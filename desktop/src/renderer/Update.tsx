import { useCallback, useEffect, useState } from "react";
import { Download, Sparkles, X } from "lucide-react";
import { bytes, call, errorText, on } from "./lib";
import { Button, Progress } from "./ui";
import { t } from "./i18n";

export interface UpdateInfo { version: string; current: string; notes: string; size: number; trusted: boolean }

/** Vérifie au démarrage puis toutes les 6 heures. */
export function useUpdate() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const check = useCallback(async () => {
    const u = await call<UpdateInfo | null>("app:checkUpdate").catch(() => null);
    setInfo(u);
    return u;
  }, []);
  useEffect(() => {
    void check();
    const timer = setInterval(() => void check(), 6 * 3600_000);
    return () => clearInterval(timer);
  }, [check]);
  return { info, check };
}

/**
 * Bandeau « nouvelle version » : notes, taille, mise à jour en un clic (téléchargement vérifié puis
 * installateur), ou « Plus tard » (ce bandeau ne revient qu'à la version suivante).
 */
export function UpdateBanner({ info }: { info: UpdateInfo | null }) {
  const [hidden, setHidden] = useState(() => localStorage.getItem("update-skip") ?? "");
  const [notes, setNotes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [p, setP] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => on<{ done: number; total: number }>("update:progress", setP), []);
  if (!info || hidden === info.version) return null;

  const install = async () => {
    setError(null);
    setBusy(true);
    try {
      await call("app:installUpdate");
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <div className="border-b border-foreground bg-foreground px-6 py-3 text-sm text-background">
      <div className="flex flex-wrap items-center gap-3">
        <Sparkles className="size-4 shrink-0" aria-hidden />
        <span className="flex-1">
          <strong>{t(`Nouvelle version ${info.version} disponible`, `New version ${info.version} available`)}</strong>{" "}
          <span className="opacity-75">{t(`(vous avez la ${info.current}, ${bytes(info.size)} à télécharger)`, `(you have ${info.current}, ${bytes(info.size)} to download)`)}</span>
        </span>
        {info.notes && <button className="underline underline-offset-2" onClick={() => setNotes((v) => !v)}>{t("Nouveautés", "What's new")}</button>}
        {info.trusted ? (
          <Button size="sm" variant="outline" className="border-background bg-background text-foreground hover:bg-muted" disabled={busy} onClick={() => void install()}>
            <Download className="size-3.5" aria-hidden /> {busy ? t("Téléchargement…", "Downloading…") : t("Mettre à jour", "Update")}
          </Button>
        ) : (
          <span className="text-xs opacity-80">{t("Annonce non signée : téléchargez-la depuis le site.", "Unsigned announcement: download it from the website.")}</span>
        )}
        {!busy && (
          <button
            title={t("Plus tard", "Later")}
            onClick={() => {
              localStorage.setItem("update-skip", info.version);
              setHidden(info.version);
            }}
            className="opacity-75 hover:opacity-100"
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>
      {notes && <p className="mt-2 whitespace-pre-line text-xs opacity-90">{info.notes}</p>}
      {busy && p && (
        <div className="mt-2 max-w-md [&_*]:border-background [&_div>div]:bg-background">
          <Progress value={p.total ? p.done / p.total : 0} label={p.done >= p.total ? t("Fichier vérifié : l'installateur s'ouvre, l'app va se fermer.", "File verified: the installer opens, the app will close.") : `${bytes(p.done)} / ${bytes(p.total)}`} />
        </div>
      )}
      {error && <p className="mt-2 text-xs font-semibold">{error}</p>}
    </div>
  );
}
