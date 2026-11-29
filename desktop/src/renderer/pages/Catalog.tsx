import { useEffect, useState } from "react";
import { Cpu, HardDrive, Search } from "lucide-react";
import type { Nav } from "../App";
import { bytes, call, errorText, money, serverAsset } from "../lib";
import { Alert, Badge, Empty, Input, Logo, PageTitle, VerificationBadge } from "../ui";
import { t } from "../i18n";

export interface CatalogItem {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  logoUrl: string | null;
  type: string;
  isDemo: boolean;
  creator: { displayName: string; verified: boolean };
  plans: { kind: string; priceAmount: string; currency: string; interval: string | null }[];
  activeVersion: { version: string; package: { status: string; runtime: string; metadata: { totalSize?: string; model?: { quantization?: string; architecture?: string }; variants?: unknown[] } } | null } | null;
  verification: "auto" | "manual" | null;
}

export function priceFrom(plans: CatalogItem["plans"]) {
  if (!plans.length) return "—";
  if (plans.some((p) => p.kind === "FREE")) return t("Gratuit", "Free");
  const p = plans[0]!;
  return `${money(p.priceAmount, p.currency)}${p.interval === "MONTH" ? t(" / mois", " / month") : p.interval === "YEAR" ? t(" / an", " / year") : ""}`;
}

/** Catalogue des IA exécutables sur ce PC. */
export function Catalog({ nav, initialQuery }: { nav: Nav; initialQuery?: string }) {
  const [q, setQ] = useState(initialQuery ?? "");
  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const r = await call<{ items: CatalogItem[] }>("catalog:search", { q: q || undefined });
        setItems(r.items);
        setError(null);
      } catch (e) {
        setError(errorText(e));
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <div className="fade-in">
      <PageTitle title={t("Catalogue", "Catalog")} subtitle={t("Des IA vérifiées (modèle réellement testé, code exécuté sans réseau, contenu relu), signées par la plateforme, exécutées sur votre PC : vos échanges ne quittent pas votre machine.", "Verified AI (model really tested, code run offline, content reviewed), signed by the platform, running on your PC: your conversations never leave your machine.")} />
      <div className="relative mb-6">
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Rechercher une IA (nom, usage, type…)", "Search an AI (name, use, type…)")} className="w-full pl-9" autoFocus />
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {items && items.length === 0 && <Empty>{q ? t("Aucun résultat : essayez un autre mot.", "No results: try another word.") : t("Aucune IA locale publiée pour le moment.", "No local AI published yet.")}</Empty>}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {items?.map((p) => {
          const pkg = p.activeVersion?.package?.status === "APPROVED" ? p.activeVersion.package : null;
          return (
            <button key={p.id} onClick={() => nav.go({ name: "product", slug: p.slug })} className="flex gap-4 border border-foreground p-5 text-left transition hover:-translate-x-px hover:-translate-y-px hover:shadow-[4px_4px_0_var(--foreground)]">
              <Logo src={serverAsset(nav.info.serverUrl, p.logoUrl)} name={p.name} />
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="truncate font-semibold">{p.name}</h2>
                  <span className="shrink-0 text-sm font-medium tabular-nums">{priceFrom(p.plans)}</span>
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{p.tagline}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <VerificationBadge level={p.verification} />
                  <Badge>{p.type}</Badge>
                  {pkg?.metadata.totalSize && (
                    <Badge>
                      <HardDrive className="size-3" aria-hidden /> {bytes(Number(pkg.metadata.totalSize))}
                    </Badge>
                  )}
                  {pkg?.metadata.model?.quantization && (
                    <Badge>
                      <Cpu className="size-3" aria-hidden /> {pkg.metadata.model.architecture} · {pkg.metadata.model.quantization}
                    </Badge>
                  )}
                  {(pkg?.metadata.variants?.length ?? 0) > 1 && <Badge>{pkg!.metadata.variants!.length} {t("variantes", "variants")}</Badge>}
                  {p.isDemo && <Badge tone="dashed">{t("Démonstration", "Demo")}</Badge>}
                </div>
                <p className="mt-3 text-xs text-muted-foreground">{t("par", "by")} {p.creator.displayName}</p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
