import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Cpu, Download, ExternalLink, Flag, Gauge, HardDrive, Heart, MemoryStick, MessageSquare, ShieldCheck, Smartphone, Star } from "lucide-react";
import type { Nav } from "../App";
import { bytes, call, date, errorText, money, num, plural, serverAsset } from "../lib";
import { Alert, Badge, Button, Card, Field, FounderBadge, Input, Logo, Select, Textarea, VerificationBadge } from "../ui";
import type { LibraryItem, ModelCard } from "../../shared/ipc";
import { bestFit, fitText } from "../compat";
import { Rating } from "./Catalog";
import { useToast } from "../toast";
import { t } from "../i18n";

interface ProductPage {
  id: string;
  slug?: string;
  name: string;
  tagline: string;
  description: string;
  logoUrl: string | null;
  type: string;
  features: string[];
  creator: { displayName: string; handle: string; verified: boolean; founder?: boolean };
  plans: { id: string; name: string; kind: string; priceAmount: string; currency: string; interval: string | null; licenseDays: number | null; features: string[] }[];
  activeVersion: { version: string } | null;
  verification: "auto" | "manual" | null;
  ratingSum?: number;
  ratingCount?: number;
  usersCount?: number;
  reviews?: { id: string; rating: number; title: string | null; body: string; createdAt: string; user: { displayName: string } }[];
  localPackage: {
    runtime: string;
    metadata: { totalSize?: string; model?: Record<string, unknown> };
    variants: { label: string; sizeBytes: string; quantization: string | null; minRamGb: number | null; minVramGb: number | null }[];
    card: ModelCard | null;
    starters: string[];
    presets: { id: string; label: string }[];
    jsonOutput: boolean;
    requirements: { minRamGb: number | null; minVramGb: number | null; contextSize: number | null };
  } | null;
}

function bestVariant(variants: NonNullable<ProductPage["localPackage"]>["variants"], vram: number | null, ram: number) {
  const bySize = [...variants].sort((a, b) => Number(b.sizeBytes) - Number(a.sizeBytes));
  return (vram ? bySize.find((v) => v.minVramGb != null && v.minVramGb <= vram * 0.9) : undefined) ?? bySize.find((v) => (v.minRamGb ?? (Number(v.sizeBytes) / 2 ** 30) * 1.2) <= ram * 0.7) ?? bySize[bySize.length - 1];
}

interface Payment {
  order: { id: string; status: string; total?: string; discount?: string; currency?: string };
  pay?: { browserUrl: string; solanaPayUrl: string; mobileReachable: boolean };
  qr: string | null;
}

const planPrice = (p: ProductPage["plans"][number]) =>
  p.kind === "FREE" ? t("Gratuit", "Free") : `${money(p.priceAmount, p.currency)}${p.interval === "MONTH" ? t(" / mois", " / month") : p.interval === "YEAR" ? t(" / an", " / year") : ""}`;

interface Me { favorite: boolean; owner: boolean; owned: boolean; canReview: boolean; review: { rating: number; title: string | null; body: string } | null }

const REASONS = (): [string, string][] => [
  ["misleading", t("Ne fait pas ce qui est annoncé", "Doesn't do what it says")],
  ["harmful", t("Contenu dangereux ou choquant", "Harmful or shocking content")],
  ["ip_infringement", t("Copie le travail de quelqu'un d'autre", "Copies someone else's work")],
  ["fraud", t("Arnaque", "Scam")],
  ["other", t("Autre", "Other")],
];

function Reviews({ p, me, onSaved }: { p: ProductPage; me: Me | null; onSaved(): Promise<void> }) {
  const toast = useToast();
  const [rating, setRating] = useState(me?.review?.rating ?? 0);
  const [title, setTitle] = useState(me?.review?.title ?? "");
  const [body, setBody] = useState(me?.review?.body ?? "");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reviews = p.reviews ?? [];
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{t("Avis", "Reviews")}</h2>
        <Rating sum={p.ratingSum} count={p.ratingCount} />
      </div>
      {reviews.length === 0 && <p className="text-sm text-muted-foreground">{t("Personne n'a encore donné son avis.", "Nobody has reviewed it yet.")}</p>}
      <ul className="flex flex-col divide-y divide-line-soft">
        {reviews.map((r) => (
          <li key={r.id} className="py-3 text-sm">
            <p className="flex items-center gap-2">
              <span className="flex" aria-label={`${r.rating}/5`}>{[1, 2, 3, 4, 5].map((n) => <Star key={n} className={`size-3 ${n <= r.rating ? "fill-current" : "text-muted-foreground"}`} aria-hidden />)}</span>
              <span className="font-medium">{r.title}</span>
            </p>
            <p className="selectable mt-1 whitespace-pre-line">{r.body}</p>
            <p className="mt-1 text-xs text-muted-foreground">{r.user.displayName} · {date(r.createdAt)}</p>
          </li>
        ))}
      </ul>
      {me?.canReview && !open && (
        <Button size="sm" variant="outline" className="mt-3" onClick={() => setOpen(true)}>
          <Star className="size-3.5" aria-hidden /> {me.review ? t("Modifier mon avis", "Edit my review") : t("Donner mon avis", "Write a review")}
        </Button>
      )}
      {open && (
        <div className="mt-4 flex flex-col gap-3 border-t border-line-soft pt-4">
          <div className="flex items-center gap-1" role="radiogroup" aria-label={t("Note", "Rating")}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} role="radio" aria-checked={rating === n} title={`${n}/5`} onClick={() => setRating(n)} className="p-0.5">
                <Star className={`size-5 ${n <= rating ? "fill-current" : "text-muted-foreground"}`} aria-hidden />
              </button>
            ))}
          </div>
          <Input value={title} maxLength={120} placeholder={t("En quelques mots (facultatif)", "In a few words (optional)")} onChange={(e) => setTitle(e.target.value)} />
          <Textarea value={body} maxLength={4000} placeholder={t("Qu'en pensez-vous ? (10 caractères au moins)", "What do you think? (at least 10 characters)")} onChange={(e) => setBody(e.target.value)} />
          {error && <p className="text-xs font-semibold">{error}</p>}
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={busy || rating < 1 || body.trim().length < 10}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await call("catalog:review", { slug: p.slug ?? "", rating, title: title.trim() || undefined, body: body.trim() });
                  toast(t("Merci pour votre avis.", "Thanks for your review."), "success");
                  setOpen(false);
                  await onSaved();
                } catch (e) {
                  setError(errorText(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t("Publier mon avis", "Post my review")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{t("Annuler", "Cancel")}</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function Report({ productId }: { productId: string }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("misleading");
  const [details, setDetails] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!open) {
    return (
      <button className="flex items-center gap-1 self-start text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setOpen(true)}>
        <Flag className="size-3" aria-hidden /> {t("Signaler un problème", "Report a problem")}
      </button>
    );
  }
  return (
    <Card className="p-4">
      <Field label={t("Quel est le problème ?", "What's wrong?")}>
        <Select value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS().map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
      </Field>
      <Textarea className="mt-2" value={details} maxLength={2000} placeholder={t("Détails (facultatif)", "Details (optional)")} onChange={(e) => setDetails(e.target.value)} />
      {error && <p className="mt-2 text-xs font-semibold">{error}</p>}
      <div className="mt-3 flex gap-2">
        <Button
          size="sm"
          onClick={async () => {
            try {
              await call("catalog:report", { productId, reason, details: details.trim() || undefined });
              toast(t("Merci : l'équipe va regarder.", "Thanks: the team will take a look."), "success");
              setOpen(false);
            } catch (e) {
              setError(errorText(e));
            }
          }}
        >
          {t("Envoyer", "Send")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{t("Annuler", "Cancel")}</Button>
      </div>
    </Card>
  );
}

export function Product({ nav, slug, renew }: { nav: Nav; slug: string; renew?: { planId: string; subscriptionId: string } }) {
  const toast = useToast();
  const [p, setP] = useState<ProductPage | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [promo, setPromo] = useState("");
  const [promoOpen, setPromoOpen] = useState(false);
  const polling = useRef(false);

  const loadAll = async () => {
    await Promise.all([
      call<ProductPage>("catalog:product", { slug }).then(setP, (e) => setError(errorText(e))),
      call<Me>("catalog:me", { slug }).then(setMe, () => undefined),
    ]);
  };
  useEffect(() => {
    void loadAll();
  }, [slug]);
  useEffect(() => {
    if (status === "PAID") call<Me>("catalog:me", { slug }).then(setMe, () => undefined);
  }, [status, slug]);

  const installNow = async () => {
    setInstalling(true);
    try {
      const lib = await call<LibraryItem[]>("library:list");
      const item = lib.find((i) => i.slug === slug);
      if (item?.packageId && item.install.state !== "installed") await call("library:install", { packageId: item.packageId });
      nav.go({ name: "library" });
    } catch (e) {
      setError(errorText(e));
      setInstalling(false);
    }
  };

  useEffect(() => {
    if (!payment || payment.order.status === "PAID" || polling.current) return;
    polling.current = true;
    let stop = false;
    void (async () => {
      while (!stop) {
        await new Promise((r) => setTimeout(r, 3000));
        try {
          const o = await call<{ status: string }>("orders:status", { id: payment.order.id });
          setStatus(o.status);
          if (o.status !== "PENDING") break;
        } catch {
        }
      }
      polling.current = false;
    })();
    return () => {
      stop = true;
      polling.current = false;
    };
  }, [payment]);

  const buy = async (planId: string, free: boolean) => {
    setError(null);
    setBusy(planId);
    try {
      const r = await call<Payment>("orders:create", { planId, free, ...(renew && renew.planId === planId ? { renewSubscriptionId: renew.subscriptionId } : {}), ...(!free && promo ? { discountCode: promo } : {}) });
      setPayment(r);
      setStatus(r.order.status);
      if (r.order.status === "PAID") await call("library:list");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  if (!p) return error ? <Alert tone="danger">{error}</Alert> : <p className="text-sm text-muted-foreground">{t("Chargement…", "Loading…")}</p>;
  const req = p.localPackage?.requirements;
  const model = p.localPackage?.metadata.model as { architecture?: string; quantization?: string; contextLength?: number; name?: string } | undefined;
  const vram = nav.info.gpu?.vramGb ?? null;
  const vramOk = req?.minVramGb == null || (vram !== null && vram >= req.minVramGb);
  const ramOk = req?.minRamGb == null || nav.info.ramGb >= req.minRamGb;
  const lp = p.localPackage;
  const fit = lp && lp.runtime === "LLAMA_CPP"
    ? bestFit(
        lp.variants.length
          ? lp.variants.map((v) => ({ sizeBytes: Number(v.sizeBytes), minRamGb: v.minRamGb, minVramGb: v.minVramGb }))
          : lp.metadata.totalSize ? [{ sizeBytes: Number(lp.metadata.totalSize), minRamGb: req?.minRamGb ?? null, minVramGb: req?.minVramGb ?? null }] : [],
        nav.info,
      )
    : null;

  return (
    <div className="fade-in">
      <button onClick={() => nav.go({ name: "catalog" })} className="mb-6 flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> {t("Catalogue", "Catalog")}
      </button>
      <div className="flex gap-5">
        <Logo src={serverAsset(nav.info.serverUrl, p.logoUrl)} name={p.name} size={72} />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight">{p.name}</h1>
          <p className="mt-1 text-muted-foreground">{p.tagline}</p>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <VerificationBadge level={p.verification} />
            {p.creator.founder && <FounderBadge />}
            <span>{t("par", "by")} {p.creator.displayName} · version {p.activeVersion?.version ?? "—"} · {p.type}</span>
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <Rating sum={p.ratingSum} count={p.ratingCount} />
            {!!p.usersCount && <span className="text-xs text-muted-foreground">{plural(p.usersCount, ["utilisateur", "utilisateurs"], ["user", "users"])}</span>}
          </div>
        </div>
        {me && !me.owner && (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            aria-pressed={me.favorite}
            onClick={async () => {
              try {
                await call("catalog:favorite", { slug });
                setMe({ ...me, favorite: !me.favorite });
                toast(me.favorite ? t("Retirée des favoris.", "Removed from favorites.") : t("Ajoutée aux favoris.", "Added to favorites."), "success");
              } catch (e) {
                setError(errorText(e));
              }
            }}
          >
            <Heart className={`size-3.5 ${me.favorite ? "fill-current" : ""}`} aria-hidden /> {me.favorite ? t("Dans vos favoris", "In your favorites") : t("Favori", "Favorite")}
          </Button>
        )}
      </div>

      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-6">
          <p className="selectable whitespace-pre-line text-sm leading-relaxed">{p.description}</p>
          {p.features.length > 0 && (
            <ul className="flex flex-col gap-2 text-sm">
              {p.features.map((f) => (
                <li key={f} className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0" aria-hidden /> {f}
                </li>
              ))}
            </ul>
          )}
          {p.localPackage && (
            <Card className="p-5">
              <h2 className="mb-3 text-sm font-semibold">{t("Sur votre PC", "On your PC")}</h2>
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
                <dt className="flex items-center gap-2 text-muted-foreground"><HardDrive className="size-4" aria-hidden /> {t("Téléchargement", "Download")}</dt>
                <dd>{p.localPackage.metadata.totalSize ? bytes(Number(p.localPackage.metadata.totalSize)) : "—"}</dd>
                {model && (
                  <>
                    <dt className="flex items-center gap-2 text-muted-foreground"><Cpu className="size-4" aria-hidden /> {t("Modèle", "Model")}</dt>
                    <dd>{[model.architecture, model.quantization, model.contextLength ? `${t("contexte", "context")} ${model.contextLength}` : null].filter(Boolean).join(" · ")}</dd>
                  </>
                )}
                {req?.minVramGb != null && (
                  <>
                    <dt className="flex items-center gap-2 text-muted-foreground"><MemoryStick className="size-4" aria-hidden /> {t("Mémoire vidéo", "Video memory")}</dt>
                    <dd>{num(req.minVramGb)} {t("Go conseillés · votre PC :", "GB recommended · your PC:")} {vram != null ? num(vram) : "?"} {t("Go", "GB")} {vramOk ? "✓" : t("(insuffisant)", "(not enough)")}</dd>
                  </>
                )}
                {req?.minRamGb != null && (
                  <>
                    <dt className="text-muted-foreground">{t("Mémoire vive", "Memory")}</dt>
                    <dd>{num(req.minRamGb)} {t("Go conseillés · votre PC :", "GB recommended · your PC:")} {num(nav.info.ramGb)} {t("Go", "GB")} {ramOk ? "✓" : t("(insuffisant)", "(not enough)")}</dd>
                  </>
                )}
              </dl>
              {p.localPackage.variants.length > 1 && (
                <div className="mt-5">
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("Variantes (une seule est téléchargée)", "Variants (only one is downloaded)")}</h3>
                  <ul className="flex flex-col gap-1 text-sm">
                    {p.localPackage.variants.map((v) => {
                      const best = bestVariant(p.localPackage!.variants, vram, nav.info.ramGb) === v;
                      return (
                        <li key={v.label} className={`flex flex-wrap items-center justify-between gap-2 border px-3 py-2 ${best ? "border-foreground" : "border-line-soft"}`}>
                          <span className="font-medium">{v.label}{v.quantization ? <span className="font-normal text-muted-foreground"> · {v.quantization}</span> : null}</span>
                          <span className="text-xs text-muted-foreground">
                            {bytes(Number(v.sizeBytes))}{v.minVramGb != null ? ` · ${v.minVramGb} ${t("Go", "GB")} VRAM` : ""}{v.minRamGb != null ? ` · ${v.minRamGb} ${t("Go", "GB")} RAM` : ""}
                            {best && <span className="ml-2 font-semibold text-foreground">{t("conseillée pour ce PC", "recommended for this PC")}</span>}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              <p className="mt-4 flex gap-2 text-xs text-muted-foreground">
                <ShieldCheck className="size-4 shrink-0" aria-hidden />
                {p.verification === "manual"
                  ? t("Contrôlée automatiquement (modèle réellement chargé et testé), puis examinée par l'équipe. Signée par la plateforme : l'app refuse tout fichier modifié.", "Checked automatically (model really loaded and tested), then reviewed by the team. Signed by the platform: the app refuses any modified file.")
                  : t("Contrôlée automatiquement : modèle réellement chargé et testé, contenu et licence relus. Signée par la plateforme : l'app refuse tout fichier modifié.", "Checked automatically: model really loaded and tested, content and licence reviewed. Signed by the platform: the app refuses any modified file.")}
              </p>
            </Card>
          )}
          {p.localPackage?.card && (
            <Card className="p-5">
              <h2 className="mb-3 text-sm font-semibold">{t("Fiche du modèle", "Model card")}</h2>
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
                {p.localPackage.card.license && (
                  <>
                    <dt className="text-muted-foreground">{t("Licence", "Licence")}</dt>
                    <dd>{p.localPackage.card.licenseUrl ? <button className="underline underline-offset-2" onClick={() => call("app:open", { url: p.localPackage!.card!.licenseUrl })}>{p.localPackage.card.license}</button> : p.localPackage.card.license}</dd>
                  </>
                )}
                {p.localPackage.card.baseModel && (<><dt className="text-muted-foreground">{t("Modèle de base", "Base model")}</dt><dd>{p.localPackage.card.baseModel}</dd></>)}
                {p.localPackage.card.languages?.length ? (<><dt className="text-muted-foreground">{t("Langues", "Languages")}</dt><dd>{p.localPackage.card.languages.join(", ")}</dd></>) : null}
                {p.localPackage.card.intendedUse && (<><dt className="text-muted-foreground">{t("Usage prévu", "Intended use")}</dt><dd className="selectable whitespace-pre-line">{p.localPackage.card.intendedUse}</dd></>)}
                {p.localPackage.card.limitations && (<><dt className="text-muted-foreground">{t("Limites", "Limitations")}</dt><dd className="selectable whitespace-pre-line">{p.localPackage.card.limitations}</dd></>)}
                {p.localPackage.card.trainingData && (<><dt className="text-muted-foreground">{t("Données d'entraînement", "Training data")}</dt><dd className="selectable whitespace-pre-line">{p.localPackage.card.trainingData}</dd></>)}
              </dl>
            </Card>
          )}
          <Reviews key={`${me?.review?.rating ?? 0}-${p.ratingCount ?? 0}`} p={p} me={me} onSaved={loadAll} />
          {p.localPackage && (p.localPackage.starters.length > 0 || p.localPackage.presets.length > 0 || p.localPackage.jsonOutput) && (
            <Card className="p-5">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold"><MessageSquare className="size-4" aria-hidden /> {t("Pour commencer", "Getting started")}</h2>
              {p.localPackage.presets.length > 0 && <p className="mb-2 text-sm">{t("Modes", "Modes")} : {p.localPackage.presets.map((x) => x.label).join(" · ")}</p>}
              {p.localPackage.jsonOutput && <p className="mb-2 text-sm">{t("Réponses structurées (JSON).", "Structured answers (JSON).")}</p>}
              <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
                {p.localPackage.starters.map((x) => <li key={x}>« {x} »</li>)}
              </ul>
            </Card>
          )}
        </div>

        <div className="flex flex-col gap-3">
          {error && <Alert tone="danger">{error}</Alert>}
          {fit && (
            <Card className={`p-4 ${fit === "too_big" ? "border-2" : ""}`}>
              <p className="flex items-center gap-2 text-sm font-semibold"><Gauge className="size-4" aria-hidden /> {fitText(fit).short}</p>
              <p className="mt-1 text-xs text-muted-foreground">{fitText(fit).long}</p>
            </Card>
          )}
          {me?.owned && status !== "PAID" && !renew && (
            <Card className="p-5">
              <p className="text-sm font-semibold">{me.owner ? t("C'est votre IA.", "This is your AI.") : t("Déjà à vous.", "Already yours.")}</p>
              <Button className="mt-3 w-full" size="sm" onClick={() => void installNow()} disabled={installing}>
                <Download className="size-4" aria-hidden /> {installing ? t("Ouverture…", "Opening…") : t("Ouvrir dans la bibliothèque", "Open in the library")}
              </Button>
            </Card>
          )}
          {payment && status !== "PAID" && payment.pay && (
            <Card className="p-5">
              <h2 className="text-sm font-semibold">{t("Paiement en crypto", "Crypto payment")}</h2>
              {payment.order.total && payment.order.currency && <p className="mt-1 text-sm font-medium tabular-nums">{t("À payer :", "To pay:")} {money(payment.order.total, payment.order.currency)}{payment.order.discount && payment.order.discount !== "0" ? ` (${t("remise", "discount")} ${money(payment.order.discount, payment.order.currency)})` : ""}</p>}
              <p className="mt-1 text-xs text-muted-foreground">{t("Signez dans votre wallet. L'accès s'ouvre dès que la blockchain confirme le paiement (environ 30 secondes).", "Sign in your wallet. Access opens as soon as the blockchain confirms the payment (about 30 seconds).")}</p>
              {payment.qr && <img src={payment.qr} alt="QR Solana Pay" className="mx-auto mt-4 size-48 border border-foreground" />}
              <p className="mt-2 flex items-center justify-center gap-1 text-xs text-muted-foreground"><Smartphone className="size-3.5" aria-hidden /> {t("Phantom ou Solflare mobile", "Phantom or Solflare mobile")}</p>
              {!payment.pay.mobileReachable && <p className="mt-2 border border-dashed border-foreground p-2 text-xs">{t("QR mobile : le serveur doit être joignable depuis Internet en https. En local, payez dans le navigateur.", "Mobile QR: the server must be reachable from the Internet over https. Locally, pay in the browser.")}</p>}
              <Button className="mt-4 w-full" variant="outline" onClick={() => call("app:open", { url: payment.pay!.browserUrl })}>
                <ExternalLink className="size-4" aria-hidden /> {t("Payer dans le navigateur", "Pay in the browser")}
              </Button>
              <p className="mt-3 text-center text-xs text-muted-foreground caret">{status === "PENDING" ? t("En attente de la confirmation on-chain", "Waiting for on-chain confirmation") : status}</p>
            </Card>
          )}
          {status === "PAID" && (
            <Card className="p-5">
              <p className="flex items-center gap-2 text-sm font-semibold"><Check className="size-4" aria-hidden /> {t("C'est à vous.", "It's yours.")}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t("L'installation se fait sur ce PC, chiffrée. Vous pouvez continuer à naviguer pendant ce temps.", "It installs on this PC, encrypted. You can keep browsing meanwhile.")}</p>
              <Button className="mt-3 w-full" onClick={() => void installNow()} disabled={installing}>
                <Download className="size-4" aria-hidden /> {installing ? t("Lancement…", "Starting…") : t("Installer maintenant", "Install now")}
              </Button>
            </Card>
          )}
          {(status === "EXPIRED" || status === "CANCELED") && <Alert tone="warning">{t("La commande a expiré sans paiement confirmé. Vous pouvez recommencer.", "The order expired without a confirmed payment. You can try again.")}</Alert>}
          {!(me?.owned && !renew) && p.plans.some((pl) => pl.kind !== "FREE") && (
            promoOpen ? (
              <Field label={t("Code promo", "Promo code")} hint={t("Appliqué au moment d'acheter.", "Applied when you buy.")}>
                <Input value={promo} maxLength={30} placeholder="BIENVENUE" className="font-mono" autoFocus onChange={(e) => setPromo(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))} />
              </Field>
            ) : (
              <button className="self-start text-xs underline underline-offset-2" onClick={() => setPromoOpen(true)}>{t("J'ai un code promo", "I have a promo code")}</button>
            )
          )}
          {!(me?.owned && !renew) && p.plans.map((plan) => (
            <Card key={plan.id} className="p-5">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-medium">{plan.name}</h3>
                <span className="text-sm font-semibold tabular-nums">{planPrice(plan)}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {plan.kind === "FREE" ? t("Sans paiement", "No payment") : plan.kind === "SUBSCRIPTION" ? t("Renouvellement manuel en crypto, rappel avant l'échéance", "Manual renewal in crypto, reminder before it ends") : plan.licenseDays ? t(`Licence de ${plan.licenseDays} jours`, `${plan.licenseDays}-day licence`) : t("Licence permanente", "Permanent licence")}
              </p>
              <Button className="mt-4 w-full" size="sm" disabled={busy !== null || status === "PENDING"} onClick={() => buy(plan.id, plan.kind === "FREE")}>
                {renew?.planId === plan.id ? t("Renouveler", "Renew") : plan.kind === "FREE" ? t("Obtenir", "Get") : t("Acheter", "Buy")}
              </Button>
            </Card>
          ))}
          <Badge tone="dashed">{t("Paiements uniquement en SOL ou USDC (Solana)", "Payments in SOL or USDC only (Solana)")}</Badge>
          <Report productId={p.id} />
        </div>
      </div>
    </div>
  );
}
