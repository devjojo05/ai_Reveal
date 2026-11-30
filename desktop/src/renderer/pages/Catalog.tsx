import { useCallback, useEffect, useMemo, useState } from "react";
import { Heart, Search, Star, Users } from "lucide-react";
import type { Nav } from "../App";
import type { AppInfo } from "../../shared/ipc";
import { call, errorText, money, num, serverAsset } from "../lib";
import { Alert, Badge, Empty, FounderBadge, Input, Logo, PageTitle, Select, VerificationBadge } from "../ui";
import { bestFit, FitBadge, type Fit } from "../compat";
import { lang, t } from "../i18n";

export interface CatalogItem {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  logoUrl: string | null;
  type: string;
  isDemo: boolean;
  ratingSum?: number;
  ratingCount?: number;
  usersCount?: number;
  category?: { slug: string; nameFr: string; nameEn: string } | null;
  creator: { displayName: string; verified: boolean; founder?: boolean };
  plans: { kind: string; priceAmount: string; currency: string; interval: string | null }[];
  activeVersion: { version: string; package: { status: string; runtime: string; metadata: { totalSize?: string; model?: { quantization?: string; architecture?: string }; variants?: { sizeBytes: string; minRamGb: number | null; minVramGb: number | null }[] } } | null } | null;
  verification: "auto" | "manual" | null;
}

interface Category { slug: string; nameFr: string; nameEn: string }

export function priceFrom(plans: CatalogItem["plans"]) {
  if (!plans.length) return "—";
  if (plans.some((p) => p.kind === "FREE")) return t("Gratuit", "Free");
  const p = plans[0]!;
  return `${money(p.priceAmount, p.currency)}${p.interval === "MONTH" ? t(" / mois", " / month") : p.interval === "YEAR" ? t(" / an", " / year") : ""}`;
}

export function fitOfItem(p: CatalogItem, info: AppInfo): Fit | null {
  const pkg = p.activeVersion?.package?.status === "APPROVED" ? p.activeVersion.package : null;
  if (!pkg || pkg.runtime !== "LLAMA_CPP") return null;
  const variants = pkg.metadata.variants ?? [];
  const needs = variants.length
    ? variants.map((v) => ({ sizeBytes: Number(v.sizeBytes), minRamGb: v.minRamGb, minVramGb: v.minVramGb }))
    : pkg.metadata.totalSize
      ? [{ sizeBytes: Number(pkg.metadata.totalSize), minRamGb: null, minVramGb: null }]
      : [];
  return bestFit(needs, info);
}

export function Rating({ sum, count }: { sum?: number; count?: number }) {
  if (!count) return <span className="text-xs text-muted-foreground">{t("Pas encore d'avis", "No reviews yet")}</span>;
  const avg = (sum ?? 0) / count;
  return (
    <span className="flex items-center gap-1 text-xs tabular-nums" title={t(`${count} avis`, `${count} reviews`)}>
      <Star className="size-3 fill-current" aria-hidden /> {avg.toLocaleString(lang() === "fr" ? "fr-FR" : "en-US", { maximumFractionDigits: 1 })} <span className="text-muted-foreground">({count})</span>
    </span>
  );
}

function Card({ p, nav, favorite, onFavorite }: { p: CatalogItem; nav: Nav; favorite: boolean; onFavorite(): void }) {
  const fit = fitOfItem(p, nav.info);
  return (
    <div className="relative flex gap-4 border border-foreground p-5 text-left transition hover:-translate-x-px hover:-translate-y-px hover:shadow-[4px_4px_0_var(--foreground)]">
      <button className="absolute inset-0" aria-label={p.name} onClick={() => nav.go({ name: "product", slug: p.slug })} />
      <Logo src={serverAsset(nav.info.serverUrl, p.logoUrl)} name={p.name} />
      <div className="pointer-events-none min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <h2 className="truncate font-semibold">{p.name}</h2>
          <span className="shrink-0 text-sm font-medium tabular-nums">{priceFrom(p.plans)}</span>
        </div>
        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{p.tagline}</p>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <FitBadge fit={fit} />
          <VerificationBadge level={p.verification} />
          {p.isDemo && <Badge tone="dashed">{t("Démonstration", "Demo")}</Badge>}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <Rating sum={p.ratingSum} count={p.ratingCount} />
          {!!p.usersCount && <span className="flex items-center gap-1"><Users className="size-3" aria-hidden /> {num(p.usersCount)}</span>}
          <span className="flex items-center gap-2">{t("par", "by")} {p.creator.displayName} {p.creator.founder && <FounderBadge />}</span>
        </div>
      </div>
      <button
        title={favorite ? t("Retirer des favoris", "Remove from favorites") : t("Ajouter aux favoris", "Add to favorites")}
        aria-pressed={favorite}
        onClick={onFavorite}
        className="relative z-10 self-start p-1 text-muted-foreground hover:text-foreground"
      >
        <Heart className={`size-4 ${favorite ? "fill-current text-foreground" : ""}`} aria-hidden />
      </button>
    </div>
  );
}

export function Catalog({ nav, initialQuery }: { nav: Nav; initialQuery?: string }) {
  const [q, setQ] = useState(initialQuery ?? "");
  const [category, setCategory] = useState("");
  const [freeOnly, setFreeOnly] = useState(false);
  const [fitsOnly, setFitsOnly] = useState(false);
  const [favOnly, setFavOnly] = useState(false);
  const [sort, setSort] = useState<"popular" | "newest" | "rating">("popular");
  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [favorites, setFavorites] = useState<CatalogItem[]>([]);
  const [forYou, setForYou] = useState<CatalogItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [retry, setRetry] = useState(0);

  const loadFavorites = useCallback(() => call<CatalogItem[]>("me:favorites").then(setFavorites, () => undefined), []);
  useEffect(() => {
    call<Category[]>("catalog:categories").then(setCategories, () => undefined);
    call<CatalogItem[]>("me:recommendations").then(setForYou, () => undefined);
    void loadFavorites();
  }, [loadFavorites]);

  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        const r = await call<{ items: CatalogItem[] }>("catalog:search", { q: q || undefined, category: category || undefined, model: freeOnly ? "FREE" : undefined, sort });
        setItems(r.items);
        setError(null);
        setOffline(false);
      } catch (e) {
        const msg = errorText(e);
        if (/injoignable|unreachable/i.test(msg)) {
          setOffline(true);
          window.dispatchEvent(new Event("aireveal:recheck"));
        } else setError(msg);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [q, category, freeOnly, sort, retry]);

  const favIds = useMemo(() => new Set(favorites.map((f) => f.id)), [favorites]);
  const toggle = async (p: CatalogItem) => {
    try {
      await call("catalog:favorite", { slug: p.slug });
      await loadFavorites();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const source = favOnly ? favorites : (items ?? []);
  const shown = source.filter((p) => !fitsOnly || (() => { const f = fitOfItem(p, nav.info); return f === null || f === "gpu" || f === "cpu"; })());
  const filtered = Boolean(q || category || freeOnly || fitsOnly || favOnly);
  const chip = (on: boolean) => `h-8 border border-foreground px-3 text-xs transition ${on ? "bg-foreground text-background" : "hover:bg-muted"}`;

  return (
    <div className="fade-in">
      <PageTitle title={t("Catalogue", "Catalog")} subtitle={t("Tout tourne sur votre PC. Ce que vous écrivez ne part pas sur Internet.", "Everything runs on your PC. What you type doesn't go online.")} />
      <div className="relative mb-3">
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Rechercher (nom, usage…)", "Search (name, use…)")} className="w-full pl-9" autoFocus />
      </div>
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <button className={chip(freeOnly)} onClick={() => setFreeOnly((v) => !v)}>{t("Gratuit", "Free")}</button>
        <button className={chip(fitsOnly)} onClick={() => setFitsOnly((v) => !v)}>{t("Tourne sur ce PC", "Runs on this PC")}</button>
        <button className={chip(favOnly)} onClick={() => setFavOnly((v) => !v)}><Heart className={`mr-1 inline size-3 ${favOnly ? "fill-current" : ""}`} aria-hidden />{t("Mes favoris", "My favorites")}{favorites.length ? ` (${favorites.length})` : ""}</button>
        {categories.length > 0 && (
          <Select className="h-8 text-xs" value={category} onChange={(e) => setCategory(e.target.value)} aria-label={t("Catégorie", "Category")}>
            <option value="">{t("Toutes les catégories", "All categories")}</option>
            {categories.map((c) => <option key={c.slug} value={c.slug}>{lang() === "fr" ? c.nameFr : c.nameEn}</option>)}
          </Select>
        )}
        <span className="flex-1" />
        <Select className="h-8 text-xs" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label={t("Trier", "Sort")}>
          <option value="popular">{t("Les plus utilisées", "Most used")}</option>
          <option value="newest">{t("Nouveautés", "Newest")}</option>
          <option value="rating">{t("Les mieux notées", "Top rated")}</option>
        </Select>
      </div>

      {offline && (
        <Empty>
          {t("Le catalogue revient avec la connexion.", "The catalog comes back with the connection.")}{" "}
          <button className="underline underline-offset-2" onClick={() => setRetry((n) => n + 1)}>{t("Réessayer", "Retry")}</button>
        </Empty>
      )}
      {error && <Alert tone="danger">{error}</Alert>}

      {!filtered && forYou.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-sm font-semibold">{t("Pour vous", "For you")}</h2>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {forYou.slice(0, 2).map((p) => <Card key={p.id} p={p} nav={nav} favorite={favIds.has(p.id)} onFavorite={() => void toggle(p)} />)}
          </div>
        </section>
      )}

      {items && shown.length === 0 && (
        <Empty>
          {favOnly
            ? t("Aucun favori pour l'instant : cliquez sur le cœur d'une IA pour la garder ici.", "No favorites yet: click the heart on an AI to keep it here.")
            : filtered
              ? t("Rien ne correspond. Essayez un autre mot ou enlevez un filtre.", "Nothing matches. Try another word or remove a filter.")
              : t("Rien de publié pour l'instant.", "Nothing published yet.")}
        </Empty>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {shown.map((p) => <Card key={p.id} p={p} nav={nav} favorite={favIds.has(p.id)} onFavorite={() => void toggle(p)} />)}
      </div>
    </div>
  );
}
