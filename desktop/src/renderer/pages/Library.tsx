import { useCallback, useEffect, useState } from "react";
import { BookOpen, ChevronDown, Download, History, Megaphone, Play, Receipt, RefreshCw, Search, Store, Trash2, Upload, X } from "lucide-react";
import type { Nav } from "../App";
import type { LibraryItem } from "../../shared/ipc";
import { bytes, call, date, ERRORS, errorText, money, on, serverAsset } from "../lib";
import { Alert, Badge, Button, Card, Input, Logo, PageTitle, Progress, Select, VerificationBadge } from "../ui";
import { MyModels } from "./MyModels";
import { useToast } from "../toast";
import { lang, locale, t } from "../i18n";

export function Library({ nav }: { nav: Nav }) {
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [recent, setRecent] = useState<{ key: string; title: string; at: string }[]>([]);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const list = await call<LibraryItem[]>("library:list");
      setItems(list);
      setError(null);
      if (list.some((i) => i.offline)) window.dispatchEvent(new Event("aireveal:recheck"));
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    void load();
    call<{ key: string; title: string; at: string }[]>("app:recent").then(setRecent, () => undefined);
    const offChanged = on("library:changed", () => void load());
    const offProgress = on<{ packageId: string; state: LibraryItem["install"]["state"]; done: number; total: number; error?: string }>("download:progress", (p) => {
      setItems((list) => {
        const prev = list?.find((i) => i.packageId === p.packageId);
        if (prev && prev.install.state !== "installed" && p.state === "installed") toast(t(`« ${prev.name} » est installé : vous pouvez le lancer.`, `"${prev.name}" is installed: you can open it.`), "success");
        return list?.map((i) => (i.packageId === p.packageId ? { ...i, install: { state: p.state, done: p.done, total: p.total, error: p.error } } : i)) ?? null;
      });
    });
    return () => {
      offChanged();
      offProgress();
    };
  }, [load]);

  return (
    <div className="fade-in">
      <PageTitle
        title={t("Bibliothèque", "Library")}
        subtitle={t("Ce qui est installé sur ce PC.", "What's installed on this PC.")}
        actions={
          <Button variant="outline" size="sm" onClick={() => void load()}>
            <RefreshCw className="size-3.5" aria-hidden /> {t("Synchroniser", "Sync")}
          </Button>
        }
      />
      {error && <Alert tone="danger">{error}</Alert>}
      {!items?.some((i) => i.offline) && <LaunchBanner nav={nav} />}
      {items && items.length === 0 && (
        <Card className="mb-6 p-6">
          <h2 className="text-lg font-semibold">{t("Bienvenue dans ai_Reveal", "Welcome to ai_Reveal")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("Pour commencer :", "To get started:")}</p>
          <div className="mt-5 grid grid-cols-3 gap-3">
            {[
              { icon: Store, title: t("Le catalogue", "The catalog"), text: t("Des modèles prêts à l'emploi, gratuits ou payants.", "Ready-to-use models, free or paid."), go: () => nav.go({ name: "catalog" }) },
              { icon: Download, title: t("Votre propre modèle", "Your own model"), text: t("Un fichier, un dossier ou un lien Hugging Face.", "A file, a folder or a Hugging Face link."), go: () => nav.go({ name: "add" }) },
              { icon: Upload, title: t("Devenir créateur", "Become a creator"), text: t("Vendez ou partagez ce que vous avez fait.", "Sell or share what you made."), go: () => nav.go({ name: "creator" }) },
            ].map((c) => (
              <button key={c.title} onClick={c.go} className="flex flex-col gap-2 border border-foreground p-4 text-left transition hover:-translate-x-px hover:-translate-y-px hover:shadow-[4px_4px_0_var(--foreground)]">
                <c.icon className="size-5" aria-hidden />
                <span className="font-medium">{c.title}</span>
                <span className="text-xs text-muted-foreground">{c.text}</span>
              </button>
            ))}
          </div>
          <button className="mt-4 flex items-center gap-1 text-sm underline underline-offset-2" onClick={() => nav.go({ name: "guide" })}><BookOpen className="size-4" aria-hidden /> {t("Lire le guide pas à pas", "Read the step-by-step guide")}</button>
        </Card>
      )}
      {recent.length > 0 && (
        <div className="mb-5 flex flex-wrap items-center gap-2 text-sm">
          <History className="size-4 text-muted-foreground" aria-hidden />
          <span className="text-muted-foreground">{t("Récemment :", "Recently:")}</span>
          {recent.map((r) => {
            const [kind, id] = r.key.split(":") as ["pkg" | "personal", string];
            const item = kind === "pkg" ? items?.find((i) => i.packageId === id && i.install.state === "installed") : null;
            if (kind === "pkg" && !item) return null;
            return (
              <button key={r.key} className="border border-foreground px-3 py-1 hover:bg-muted" onClick={() => nav.go(kind === "pkg" ? { name: "run", packageId: id, title: r.title, productId: item?.productId } : { name: "personal", id, title: r.title })}>
                <Play className="mr-1 inline size-3" aria-hidden />{r.title}
              </button>
            );
          })}
        </div>
      )}
      {items && items.length > 4 && (
        <div className="relative mb-4">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Filtrer", "Filter")} className="w-full pl-9" />
        </div>
      )}
      <div className="flex flex-col gap-3">
        {items?.filter((i) => !q || `${i.name} ${i.tagline} ${i.creator}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => Number(b.install.state === "installed") - Number(a.install.state === "installed")).map((i) => (
          <div key={i.productId} className="flex items-center gap-4 border border-foreground p-4">
            <Logo src={serverAsset(nav.info.serverUrl, i.logoUrl)} name={i.name} size={44} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate font-semibold">{i.name}</h2>
                {i.version && <Badge>v{i.version}</Badge>}
                <VerificationBadge level={i.verification} />
                {i.owner && <Badge tone="dashed">{t("À vous", "Yours")}</Badge>}
                {i.access && !i.access.expired && <Badge>{i.access.plan}{i.access.endsAt ? ` · ${t("jusqu'au", "until")} ${date(i.access.endsAt)}` : ""}</Badge>}
                {i.access?.expired && <Badge tone="strong">{t("Accès terminé", "Access ended")}{i.access.endsAt ? ` ${t("le", "on")} ${date(i.access.endsAt)}` : ""}</Badge>}
              </div>
              <p className="mt-0.5 truncate text-sm text-muted-foreground">{i.tagline}</p>
              {i.install.state === "downloading" || i.install.state === "verifying" ? (
                <div className="mt-2 max-w-md">
                  <Progress value={i.install.total ? i.install.done / i.install.total : 0} label={i.install.state === "verifying" ? t("Vérification de l'empreinte…", "Verifying the fingerprint…") : `${bytes(i.install.done)} / ${bytes(i.install.total)}`} />
                </div>
              ) : i.install.state === "error" ? (
                <p className="mt-1 text-xs font-medium">{t("Échec", "Failed")} : {ERRORS[i.install.error ?? ""] ?? i.install.error}</p>
              ) : !i.packageId ? (
                <p className="mt-1 text-xs text-muted-foreground">{t("Aucune version validée pour le moment.", "No approved version yet.")}</p>
              ) : (
                <p className="mt-1 text-xs text-muted-foreground">
                  {bytes(i.sizeBytes)}
                  {i.licenceValidUntil ? ` · ${t("licence valable hors ligne jusqu'au", "offline licence valid until")} ${date(i.licenceValidUntil)}` : ""}
                </p>
              )}
              {i.variants.length > 1 && i.install.state !== "downloading" && i.install.state !== "verifying" && (
                <label className="mt-2 flex max-w-md items-center gap-2 text-xs">
                  <span className="text-muted-foreground">{t("Variante", "Variant")}</span>
                  <Select
                    className="h-8 flex-1 text-xs"
                    value={i.variants.find((v) => v.selected)?.fileId ?? ""}
                    onChange={async (e) => {
                      try {
                        await call("library:selectVariant", { packageId: i.packageId, fileId: e.target.value });
                      } catch (err) {
                        setError(errorText(err));
                      }
                    }}
                  >
                    {i.variants.map((v) => (
                      <option key={v.fileId} value={v.fileId}>
                        {v.label}{v.quantization ? ` · ${v.quantization}` : ""} · {bytes(v.sizeBytes)}{v.minVramGb != null ? ` · ${v.minVramGb} ${t("Go", "GB")} VRAM` : ""}{v.recommended ? t(" · conseillée", " · recommended") : ""}{v.downloaded ? t(" · installée", " · installed") : ""}
                      </option>
                    ))}
                  </Select>
                </label>
              )}
            </div>
            <div className="flex shrink-0 gap-2">
              {i.access?.renew && (i.access.expired || (i.access.endsAt && new Date(i.access.endsAt).getTime() - Date.now() < 7 * 86_400_000)) && (
                <Button variant={i.access.expired ? "primary" : "outline"} onClick={() => nav.go({ name: "product", slug: i.slug, renew: i.access!.renew! })}>
                  <RefreshCw className="size-4" aria-hidden /> {t("Renouveler", "Renew")}
                </Button>
              )}
              {i.packageId && i.install.state === "installed" && !i.access?.expired && (
                <>
                  <Button onClick={() => nav.go({ name: "run", packageId: i.packageId!, title: i.name, productId: i.productId })}>
                    <Play className="size-4" aria-hidden /> {t("Lancer", "Open")}
                  </Button>
                  <Button
                    variant="ghost"
                    title={t("Supprimer du disque (l'IA reste dans votre bibliothèque)", "Delete from disk (the AI stays in your library)")}
                    onClick={async () => {
                      if (!window.confirm(t(`Supprimer « ${i.name} » de ce PC ? Vous pourrez la réinstaller à tout moment.`, `Delete "${i.name}" from this PC? You can reinstall it at any time.`))) return;
                      await call("library:remove", { packageId: i.packageId });
                      await load();
                    }}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </>
              )}
              {i.packageId && (i.install.state === "none" || i.install.state === "error") && (
                <Button variant="outline" onClick={() => call("library:install", { packageId: i.packageId })}>
                  <Download className="size-4" aria-hidden /> {t("Installer", "Install")}
                </Button>
              )}
              {i.packageId && i.install.state === "downloading" && (
                <Button variant="ghost" onClick={() => call("library:cancel", { packageId: i.packageId })}>
                  <X className="size-4" aria-hidden /> {t("Pause", "Pause")}
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
      <div id="my-models" className="mt-8">
        <MyModels nav={nav} />
      </div>
      {!items?.some((i) => i.offline) && <Purchases nav={nav} />}
    </div>
  );
}

interface Purchase {
  id: string;
  status: string;
  total: string;
  discount: string;
  currency: string;
  createdAt: string;
  product: { name: string; slug: string };
  plan: { name: string; kind: string };
  invoice: { id: string; number: string } | null;
}

function Purchases({ nav }: { nav: Nav }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Purchase[] | null>(null);
  useEffect(() => {
    if (open && !list) call<Purchase[]>("me:purchases").then(setList, () => setList([]));
  }, [open, list]);
  const label = (s: string) => ({ PAID: t("Payé", "Paid"), REFUNDED: t("Remboursé", "Refunded"), PENDING: t("En attente", "Pending") })[s] ?? s;
  return (
    <div className="mt-8 border border-foreground">
      <button className="flex w-full items-center justify-between px-5 py-4 text-left" onClick={() => setOpen((v) => !v)}>
        <span className="flex items-center gap-2 text-sm font-semibold"><Receipt className="size-4" aria-hidden /> {t("Mes achats", "My purchases")}</span>
        <ChevronDown className={`size-4 transition ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <div className="border-t border-foreground px-5 py-3">
          {!list && <p className="text-sm text-muted-foreground">{t("Chargement…", "Loading…")}</p>}
          {list?.length === 0 && <p className="text-sm text-muted-foreground">{t("Aucun achat pour l'instant.", "No purchases yet.")}</p>}
          <ul className="flex flex-col divide-y divide-line-soft text-sm">
            {list?.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="w-28 text-xs text-muted-foreground">{date(o.createdAt)}</span>
                <button className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => nav.go({ name: "product", slug: o.product.slug })}>{o.product.name} <span className="text-muted-foreground">· {o.plan.name}</span></button>
                <span className="tabular-nums">{o.plan.kind === "FREE" ? t("Gratuit", "Free") : money(o.total, o.currency)}</span>
                <Badge tone={o.status === "PAID" ? "solid" : "dashed"}>{o.plan.kind === "FREE" && o.status === "PAID" ? t("Obtenu", "Claimed") : label(o.status)}</Badge>
                {o.invoice && (
                  <button className="text-xs underline underline-offset-2" onClick={() => void call("app:open", { url: `${nav.info.serverUrl}/invoices/${o.invoice!.id}` }).catch(() => undefined)}>
                    {t("Facture", "Invoice")} {o.invoice.number}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

interface ProgramTeaser {
  settings: { enabled: boolean; standardCommissionBps: number; founder: { left: number; commissionBps: number }; ambassador: { bps: number } };
  applications: { status: string }[];
}

function LaunchBanner({ nav }: { nav: Nav }) {
  const [p, setP] = useState<ProgramTeaser | null>(null);
  const [hidden, setHidden] = useState(() => localStorage.getItem("program-banner-hidden") === "1");
  useEffect(() => {
    if (!hidden) call<ProgramTeaser>("program:get").then(setP, () => undefined);
  }, [hidden]);
  if (hidden || !p || !p.settings.enabled || p.applications.some((a) => a.status === "PENDING" || a.status === "ACCEPTED")) return null;
  const pct = (bps: number) => `${(bps / 100).toLocaleString(locale())}${lang() === "fr" ? " %" : "%"}`;
  const s = p.settings;
  return (
    <div className="mb-6 flex items-center gap-4 border-2 border-foreground p-4">
      <Megaphone className="size-6 shrink-0" aria-hidden />
      <div className="flex-1 text-sm">
        <p className="font-semibold">{t("Lancement d'ai_Reveal : rejoignez le programme créateur", "ai_Reveal launch: join the creator program")}</p>
        <p className="mt-0.5 text-muted-foreground">
          {s.founder.left > 0
            ? t(`Créateurs d'IA : commission de ${pct(s.founder.commissionBps)} au lieu de ${pct(s.standardCommissionBps)} (${s.founder.left} places). `, `AI creators: ${pct(s.founder.commissionBps)} commission instead of ${pct(s.standardCommissionBps)} (${s.founder.left} seats). `)
            : ""}
          {t(`Influenceurs : ${pct(s.ambassador.bps)} de chaque achat des personnes que vous amenez.`, `Influencers: ${pct(s.ambassador.bps)} of every purchase by people you bring.`)}
        </p>
      </div>
      <Button size="sm" onClick={() => nav.go({ name: "program" })}>{t("Découvrir", "Learn more")}</Button>
      <button
        title={t("Masquer", "Hide")}
        className="opacity-60 hover:opacity-100"
        onClick={() => {
          localStorage.setItem("program-banner-hidden", "1");
          setHidden(true);
        }}
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
