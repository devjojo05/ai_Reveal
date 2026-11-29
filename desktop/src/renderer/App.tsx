import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, Boxes, FileDown, Library as LibraryIcon, LogOut, Moon, Search, Settings as SettingsIcon, Store, Sun, Upload } from "lucide-react";
import type { AppInfo, DroppedFile, LibraryItem, PersonalModelInfo } from "../shared/ipc";
import { call, errorText } from "./lib";
import { lang, setLang, t, type Lang } from "./i18n";
import { ToastProvider, useToast } from "./toast";
import { Login } from "./pages/Login";
import { Catalog } from "./pages/Catalog";
import { Product } from "./pages/Product";
import { Library } from "./pages/Library";
import { Run, RunPersonal } from "./pages/Run";
import { Publish } from "./pages/Publish";
import { Settings } from "./pages/Settings";
import { Guide } from "./pages/Guide";
import { UpdateBanner, useUpdate } from "./Update";

export type Route =
  | { name: "catalog"; q?: string }
  | { name: "product"; slug: string; renew?: { planId: string; subscriptionId: string } }
  | { name: "library" }
  | { name: "run"; packageId: string; title: string }
  | { name: "personal"; id: string; title: string }
  | { name: "publish" }
  | { name: "guide"; section?: string }
  | { name: "settings" };

export interface Nav {
  go(r: Route): void;
  info: AppInfo;
  refresh(): Promise<void>;
  update?: import("./Update").UpdateInfo | null;
  checkUpdate?: () => Promise<import("./Update").UpdateInfo | null>;
}

/** Événement envoyé aux pages quand des fichiers sont déposés sur la fenêtre (la page Publier les prend). */
export const DROP_EVENT = "aimarket-drop";

/** Changer de langue : l'interface est remontée (les sessions d'IA du processus principal restent ouvertes). */
export const LangContext = { set: (_l: Lang) => undefined as void };

export function App() {
  const [l, setL] = useState<Lang>(lang());
  LangContext.set = (next: Lang) => {
    setLang(next);
    void call("settings:set", { lang: next }).catch(() => undefined);
    setL(next);
  };
  useEffect(() => void call("settings:set", { lang: l }).catch(() => undefined), []);
  return (
    <ToastProvider key={l}>
      <Shell />
    </ToastProvider>
  );
}

/** Page affichée : conservée quand l'interface est remontée (changement de langue). */
let lastRoute: Route = { name: "library" };

function Shell() {
  const toast = useToast();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [route, setRouteState] = useState<Route>(() => (lastRoute.name === "run" || lastRoute.name === "personal" ? { name: "library" } : lastRoute));
  const setRoute = useCallback((r: Route) => {
    lastRoute = r;
    setRouteState(r);
  }, []);
  const [dark, setDark] = useState(document.documentElement.classList.contains("dark"));
  const [dragging, setDragging] = useState(false);
  const [palette, setPalette] = useState(false);
  const update = useUpdate();
  const routeRef = useRef(route);
  routeRef.current = route;

  const refresh = useCallback(async () => {
    try {
      setInfo(await call<AppInfo>("app:info"));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => void refresh(), [refresh]);

  // Raccourcis clavier : Ctrl+K recherche, Ctrl+1…5 onglets, Échap ferme la recherche.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((v) => !v);
      } else if (e.key === "Escape") setPalette(false);
      else if ((e.ctrlKey || e.metaKey) && /^[1-5]$/.test(e.key)) {
        e.preventDefault();
        const order = ["library", "catalog", "publish", "guide", "settings"] as const;
        setRoute({ name: order[Number(e.key) - 1]! } as Route);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Glisser-déposer : un .gguf devient un modèle personnel (ou une variante sur la page Publier).
  useEffect(() => {
    let depth = 0;
    const over = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const enter = (e: DragEvent) => {
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const drop = async (e: DragEvent) => {
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length) return;
      const dropped = await window.aimarket.dropped(files);
      if (routeRef.current.name === "publish") {
        window.dispatchEvent(new CustomEvent<DroppedFile[]>(DROP_EVENT, { detail: dropped }));
        return;
      }
      const models = dropped.filter((d) => d.kind === "gguf");
      if (!models.length) return toast(dropped.some((d) => d.kind === "project") ? t("Projet détecté : ouvrez l'onglet Publier pour le publier.", "Project detected: open the Publish tab to publish it.") : t("Déposez un fichier .gguf pour l'ajouter à vos modèles.", "Drop a .gguf file to add it to your models."), "warning");
      try {
        const added = await call<PersonalModelInfo[]>("personal:addDropped", { paths: models.map((m) => m.path) });
        toast(t(`${added.length} modèle(s) ajouté(s) à « Mes modèles ».`, `${added.length} model(s) added to "My models".`), "success");
        window.dispatchEvent(new Event("aimarket-personal"));
        setRoute({ name: "library" });
      } catch (err) {
        toast(errorText(err), "warning");
      }
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [toast]);

  const toggleTheme = () => {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("theme", next ? "dark" : "light");
    setDark(next);
  };

  if (!info) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 text-sm text-muted-foreground">
        <span className="flex size-12 animate-pulse items-center justify-center bg-foreground text-xl font-bold text-background">A</span>
        {error ? (
          <>
            <span>{t("Démarrage impossible", "Cannot start")} : {error}</span>
            <button className="underline underline-offset-2" onClick={() => void refresh()}>{t("Réessayer", "Try again")}</button>
          </>
        ) : (
          t("Démarrage…", "Starting…")
        )}
      </div>
    );
  }
  if (!info.user) return <Login info={info} onDone={refresh} />;

  const nav: Nav = { go: setRoute, info, refresh, update: update.info, checkUpdate: update.check };
  const items = [
    { key: "library", label: t("Bibliothèque", "Library"), icon: LibraryIcon },
    { key: "catalog", label: t("Catalogue", "Catalog"), icon: Store },
    { key: "publish", label: t("Publier", "Publish"), icon: Upload },
    { key: "guide", label: t("Guide", "Guide"), icon: BookOpen },
    { key: "settings", label: t("Réglages", "Settings"), icon: SettingsIcon },
  ] as const;
  const active = route.name === "product" ? "catalog" : route.name === "run" || route.name === "personal" ? "library" : route.name;
  const fullHeight = route.name === "run" || route.name === "personal";

  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r border-foreground">
        <div className="flex h-16 items-center gap-2 border-b border-foreground px-5">
          <span className="flex size-7 items-center justify-center bg-foreground text-sm font-bold text-background">A</span>
          <span className="font-semibold tracking-tight">ai_Reveal</span>
        </div>
        <button onClick={() => setPalette(true)} className="mx-3 mt-3 flex h-9 items-center gap-2 border border-line-soft px-3 text-left text-xs text-muted-foreground hover:border-foreground">
          <Search className="size-3.5" aria-hidden /> {t("Rechercher", "Search")} <kbd className="ml-auto font-mono">Ctrl K</kbd>
        </button>
        <nav className="flex flex-1 flex-col gap-1 p-3">
          {items.map(({ key, label, icon: Icon }, i) => (
            <button
              key={key}
              onClick={() => setRoute({ name: key } as Route)}
              className={`group flex h-10 items-center gap-3 px-3 text-left text-sm transition ${active === key ? "bg-foreground text-background" : "hover:translate-x-0.5 hover:bg-muted"}`}
              title={`Ctrl+${i + 1}`}
            >
              <Icon className="size-4" aria-hidden /> {label}
            </button>
          ))}
        </nav>
        <div className="border-t border-foreground p-4 text-xs">
          <div className="flex items-center gap-2">
            <Boxes className="size-4 shrink-0" aria-hidden />
            <span className="truncate font-medium">{info.user.displayName}</span>
          </div>
          {info.user.wallet && <p className="mt-1 truncate font-mono text-muted-foreground">{info.user.wallet}</p>}
          <div className="mt-3 flex gap-1">
            <button onClick={toggleTheme} className="flex h-8 flex-1 items-center justify-center gap-1 border border-foreground hover:bg-muted" title={dark ? t("Thème clair", "Light theme") : t("Thème sombre", "Dark theme")}>
              {dark ? <Sun className="size-3.5" aria-hidden /> : <Moon className="size-3.5" aria-hidden />}
            </button>
            <button
              onClick={async () => {
                if (!window.confirm(t("Se déconnecter ? La clé de cet appareil sera révoquée ; vos IA installées restent sur le disque.", "Sign out? This device's key will be revoked; your installed AIs stay on disk."))) return;
                await call("auth:logout");
                await refresh();
              }}
              className="flex h-8 flex-1 items-center justify-center gap-1 border border-foreground hover:bg-muted"
              title={t("Déconnexion", "Sign out")}
            >
              <LogOut className="size-3.5" aria-hidden />
            </button>
          </div>
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <UpdateBanner info={update.info} />
        <div className="min-h-0 flex-1 overflow-y-auto">
        <div key={route.name} className={fullHeight ? "h-full" : "mx-auto max-w-5xl px-10 py-10"}>
          {route.name === "catalog" && <Catalog nav={nav} initialQuery={route.q} />}
          {route.name === "product" && <Product nav={nav} slug={route.slug} renew={route.renew} />}
          {route.name === "library" && <Library nav={nav} />}
          {route.name === "run" && <Run nav={nav} packageId={route.packageId} title={route.title} />}
          {route.name === "personal" && <RunPersonal nav={nav} id={route.id} title={route.title} />}
          {route.name === "publish" && <Publish nav={nav} />}
          {route.name === "guide" && <Guide nav={nav} section={route.section} />}
          {route.name === "settings" && <Settings nav={nav} />}
        </div>
        </div>
      </main>
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-background/80">
          <div className="flex flex-col items-center gap-3 border-2 border-dashed border-foreground bg-background px-16 py-12 text-center">
            <FileDown className="size-10" aria-hidden />
            <p className="text-lg font-semibold">{t("Déposez votre modèle ici", "Drop your model here")}</p>
            <p className="text-sm text-muted-foreground">{route.name === "publish" ? t("Fichiers .gguf (variantes) ou dossier de projet à publier", ".gguf files (variants) or a project folder to publish") : t("Fichier .gguf : ajouté à « Mes modèles », utilisable tout de suite", ".gguf file: added to \"My models\", ready to use")}</p>
          </div>
        </div>
      )}
      {palette && <Palette nav={nav} close={() => setPalette(false)} />}
    </div>
  );
}

/** Recherche rapide (Ctrl+K) : pages, IA de la bibliothèque, modèles personnels, recherche au catalogue. */
function Palette({ nav, close }: { nav: Nav; close: () => void }) {
  const [q, setQ] = useState("");
  const [lib, setLib] = useState<LibraryItem[]>([]);
  const [mine, setMine] = useState<PersonalModelInfo[]>([]);
  const [sel, setSel] = useState(0);
  useEffect(() => {
    call<LibraryItem[]>("library:list").then(setLib, () => undefined);
    call<PersonalModelInfo[]>("personal:list").then(setMine, () => undefined);
  }, []);
  const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const match = (s: string) => !q || norm(s).includes(norm(q));
  const actions: { label: string; hint: string; run: () => void }[] = [
    ...lib.filter((i) => i.install.state === "installed" && i.packageId && match(i.name)).map((i) => ({ label: `${t("Lancer", "Open")} ${i.name}`, hint: t("Bibliothèque", "Library"), run: () => nav.go({ name: "run", packageId: i.packageId!, title: i.name }) })),
    ...mine.filter((m) => match(m.name)).map((m) => ({ label: `${t("Lancer", "Open")} ${m.name}`, hint: t("Mes modèles", "My models"), run: () => nav.go({ name: "personal", id: m.id, title: m.name }) })),
    ...([[t("Bibliothèque", "Library"), "library"], [t("Catalogue", "Catalog"), "catalog"], [t("Publier une IA", "Publish an AI"), "publish"], [t("Guide : ajouter une IA", "Guide: add an AI"), "guide"], [t("Réglages", "Settings"), "settings"]] as const).filter(([l]) => match(l)).map(([l, r]) => ({ label: l, hint: t("Aller à", "Go to"), run: () => nav.go({ name: r } as Route) })),
    ...(q ? [{ label: t(`Chercher « ${q} » au catalogue`, `Search "${q}" in the catalog`), hint: t("Catalogue", "Catalog"), run: () => nav.go({ name: "catalog", q }) }] : []),
  ].slice(0, 9);
  const choose = (i: number) => {
    actions[i]?.run();
    close();
  };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-background/70 pt-32" onClick={close}>
      <div className="w-[560px] border border-foreground bg-background shadow-[6px_6px_0_var(--foreground)]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-foreground px-4">
          <Search className="size-4" aria-hidden />
          <input
            autoFocus
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.min(s + 1, actions.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(s - 1, 0));
              } else if (e.key === "Enter") choose(sel);
            }}
            placeholder={t("Une IA, une page, une recherche…", "An AI, a page, a search…")}
            className="h-12 flex-1 bg-transparent text-sm outline-none"
          />
          <kbd className="font-mono text-xs text-muted-foreground">{t("Échap", "Esc")}</kbd>
        </div>
        <ul className="max-h-80 overflow-y-auto py-1">
          {actions.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">{t("Rien trouvé.", "Nothing found.")}</li>}
          {actions.map((a, i) => (
            <li key={a.label}>
              <button onMouseEnter={() => setSel(i)} onClick={() => choose(i)} className={`flex w-full items-center justify-between px-4 py-2.5 text-left text-sm ${i === sel ? "bg-foreground text-background" : ""}`}>
                <span>{a.label}</span>
                <span className={`text-xs ${i === sel ? "opacity-70" : "text-muted-foreground"}`}>{a.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
