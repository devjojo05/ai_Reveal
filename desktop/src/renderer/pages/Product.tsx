import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Cpu, ExternalLink, HardDrive, MemoryStick, MessageSquare, ShieldCheck, Smartphone } from "lucide-react";
import type { Nav } from "../App";
import { bytes, call, errorText, money, num, serverAsset } from "../lib";
import { Alert, Badge, Button, Card, Logo, VerificationBadge } from "../ui";
import type { ModelCard } from "../../shared/ipc";
import { t } from "../i18n";

interface ProductPage {
  id: string;
  name: string;
  tagline: string;
  description: string;
  logoUrl: string | null;
  type: string;
  features: string[];
  creator: { displayName: string; handle: string; verified: boolean };
  plans: { id: string; name: string; kind: string; priceAmount: string; currency: string; interval: string | null; licenseDays: number | null; features: string[] }[];
  activeVersion: { version: string } | null;
  verification: "auto" | "manual" | null;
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

/** Variante conseillée pour ce PC : la plus précise qui tient sur la carte graphique, sinon en mémoire. */
function bestVariant(variants: NonNullable<ProductPage["localPackage"]>["variants"], vram: number | null, ram: number) {
  const bySize = [...variants].sort((a, b) => Number(b.sizeBytes) - Number(a.sizeBytes));
  return (vram ? bySize.find((v) => v.minVramGb != null && v.minVramGb <= vram * 0.9) : undefined) ?? bySize.find((v) => (v.minRamGb ?? (Number(v.sizeBytes) / 2 ** 30) * 1.2) <= ram * 0.7) ?? bySize[bySize.length - 1];
}

interface Payment {
  order: { id: string; status: string };
  pay?: { browserUrl: string; solanaPayUrl: string; mobileReachable: boolean };
  qr: string | null;
}

const planPrice = (p: ProductPage["plans"][number]) =>
  p.kind === "FREE" ? t("Gratuit", "Free") : `${money(p.priceAmount, p.currency)}${p.interval === "MONTH" ? t(" / mois", " / month") : p.interval === "YEAR" ? t(" / an", " / year") : ""}`;

export function Product({ nav, slug, renew }: { nav: Nav; slug: string; renew?: { planId: string; subscriptionId: string } }) {
  const [p, setP] = useState<ProductPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const polling = useRef(false);

  useEffect(() => {
    call<ProductPage>("catalog:product", { slug }).then(setP, (e) => setError(errorText(e)));
  }, [slug]);

  // Le paiement n'est accordé qu'après finalisation de la transaction sur Solana : on interroge le serveur.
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
          /* réessai au tour suivant */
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
      const r = await call<Payment>("orders:create", { planId, free, ...(renew && renew.planId === planId ? { renewSubscriptionId: renew.subscriptionId } : {}) });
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

  return (
    <div className="fade-in">
      <button onClick={() => nav.go({ name: "catalog" })} className="mb-6 flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> {t("Catalogue", "Catalog")}
      </button>
      <div className="flex gap-5">
        <Logo src={serverAsset(nav.info.serverUrl, p.logoUrl)} name={p.name} size={72} />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{p.name}</h1>
          <p className="mt-1 text-muted-foreground">{p.tagline}</p>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <VerificationBadge level={p.verification} />
            <span>{t("par", "by")} {p.creator.displayName} · version {p.activeVersion?.version ?? "—"} · {p.type}</span>
          </p>
        </div>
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
                    <dd>{req.minVramGb} {t("Go conseillés · votre PC :", "GB recommended · your PC:")} {vram != null ? num(vram) : "?"} {t("Go", "GB")} {vramOk ? "✓" : t("— insuffisant", "— not enough")}</dd>
                  </>
                )}
                {req?.minRamGb != null && (
                  <>
                    <dt className="text-muted-foreground">{t("Mémoire vive", "Memory")}</dt>
                    <dd>{req.minRamGb} {t("Go conseillés · votre PC :", "GB recommended · your PC:")} {num(nav.info.ramGb)} {t("Go", "GB")} {ramOk ? "✓" : t("— insuffisant", "— not enough")}</dd>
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
          {payment && status !== "PAID" && payment.pay && (
            <Card className="p-5">
              <h2 className="text-sm font-semibold">{t("Paiement en crypto", "Crypto payment")}</h2>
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
            <Alert tone="success">
              {t("Accès obtenu.", "Access granted.")} <button className="underline underline-offset-2" onClick={() => nav.go({ name: "library" })}>{t("Installer depuis la bibliothèque →", "Install from the library →")}</button>
            </Alert>
          )}
          {(status === "EXPIRED" || status === "CANCELED") && <Alert tone="warning">{t("La commande a expiré sans paiement confirmé. Vous pouvez recommencer.", "The order expired without a confirmed payment. You can try again.")}</Alert>}
          {p.plans.map((plan) => (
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
        </div>
      </div>
    </div>
  );
}
