import { useCallback, useEffect, useState } from "react";
import { Award, Check, Copy, Gift, Megaphone, Send, Users } from "lucide-react";
import type { Nav } from "../App";
import { call, copy, date, errorText, money, num } from "../lib";
import { Alert, Badge, Button, Card, Field, Input, PageTitle, Progress, Textarea } from "../ui";
import { lang, locale, t } from "../i18n";
import { useToast } from "../toast";

type Track = "CREATOR" | "AMBASSADOR";
type Status = "PENDING" | "ACCEPTED" | "REJECTED" | "WITHDRAWN";

interface Application {
  id: string;
  track: Track;
  status: Status;
  reviewNote: string | null;
  benefitsUntil: string | null;
  createdAt: string;
  canReapplyAt: string | null;
}

export interface Overview {
  settings: {
    enabled: boolean;
    standardCommissionBps: number;
    standardAffiliateBps: number;
    holdDays: number;
    founder: { slots: number; taken: number; left: number; commissionBps: number; months: number };
    ambassador: { bps: number; months: number; buyerDiscountBps: number; feePct: number; buyerFeeDiscountPct: number };
  };
  applications: Application[];
  referral: null | { code: string; link: string; clicks: number; signups: number; creators: number; conversions: number; totals: Record<string, Record<string, string>> };
  redeem: { allowed: boolean; alreadyReferred: boolean; days: number };
  proofCode: string;
}

const LANGS = [
  ["fr", "Français", "French"],
  ["en", "Anglais", "English"],
  ["es", "Espagnol", "Spanish"],
  ["de", "Allemand", "German"],
  ["it", "Italien", "Italian"],
  ["pt", "Portugais", "Portuguese"],
  ["ar", "Arabe", "Arabic"],
  ["other", "Autre", "Other"],
] as const;

const pct = (bps: number) => `${(bps / 100).toLocaleString(locale())}${lang() === "fr" ? " %" : "%"}`;

export function Program({ nav }: { nav: Nav }) {
  const toast = useToast();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<Track | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await call<Overview>("program:get"));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  if (!data) return error ? <Alert tone="danger">{error}</Alert> : <p className="text-sm text-muted-foreground">{t("Chargement…", "Loading…")}</p>;
  const s = data.settings;
  const feeNum = (10 * s.standardCommissionBps) / 10_000;
  const nf = (n: number) => n.toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const ex = { fee: nf(feeNum), buyerFee: nf(feeNum * (1 - s.ambassador.buyerFeeDiscountPct / 100)), amb: nf(feeNum * (s.ambassador.feePct / 100)) };
  const feeCut = t(`${s.ambassador.buyerFeeDiscountPct} % de frais en moins`, `${s.ambassador.buyerFeeDiscountPct}% lower fees`);
  const app = (track: Track) => data.applications.find((a) => a.track === track);

  return (
    <div className="fade-in flex flex-col gap-6">
      <PageTitle
        title={t("Programme créateur", "Creator program")}
        subtitle={t(
          "Deux façons de nous rejoindre au lancement : publier vos modèles avec une commission réduite, ou parler de l'app et toucher une part des achats.",
          "Two ways to join us at launch: publish your models with a reduced commission, or talk about the app and earn a share of purchases.",
        )}
      />
      <p className="-mt-8 text-sm text-muted-foreground">
        {t("Jamais publié de modèle ?", "Never published a model?")} <button className="underline underline-offset-2" onClick={() => nav.go({ name: "creator" })}>{t("Comment devenir créateur", "How to become a creator")}</button>
      </p>
      {error && <Alert tone="danger">{error}</Alert>}
      {!s.enabled && <Alert tone="warning">{t("Les candidatures sont fermées pour le moment. Les membres gardent leurs avantages.", "Applications are closed for now. Members keep their benefits.")}</Alert>}

      <div className="grid grid-cols-2 gap-4">
        <TrackCard
          icon={Award}
          title={t("Créateur fondateur", "Founding creator")}
          perks={[
            t(`Commission de ${pct(s.founder.commissionBps)} au lieu de ${pct(s.standardCommissionBps)} sur vos ventes pendant ${s.founder.months} mois.`, `${pct(s.founder.commissionBps)} commission instead of ${pct(s.standardCommissionBps)} on your sales for ${s.founder.months} months.`),
            t("Badge « Créateur fondateur » sur vos IA, pour toujours.", "\"Founding creator\" badge on your AIs, forever."),
            t("Paiements directs sur votre wallet, comme pour tous les créateurs.", "Payments go straight to your wallet, like for every creator."),
          ]}
          extra={
            <div className="mt-4">
              <Progress value={s.founder.slots ? s.founder.taken / s.founder.slots : 1} label={t(`${num(s.founder.left)} place(s) restante(s) sur ${num(s.founder.slots)}`, `${num(s.founder.left)} seat(s) left out of ${num(s.founder.slots)}`)} />
            </div>
          }
          application={app("CREATOR")}
          full={s.founder.left <= 0}
          enabled={s.enabled}
          onApply={() => setForm("CREATOR")}
          onChange={load}
          benefit={(a) => t(`Commission de ${pct(s.founder.commissionBps)} jusqu'au ${date(a.benefitsUntil!)}. Publiez depuis l'onglet Publier.`, `${pct(s.founder.commissionBps)} commission until ${date(a.benefitsUntil!)}. Publish from the Publish tab.`)}
        />
        <TrackCard
          icon={Megaphone}
          title={t("Ambassadeur", "Ambassador")}
          perks={[
            t(`Sur un achat à 10 avec ${ex.fee} de frais, la personne venue avec votre code paie ${ex.buyerFee} de frais au lieu de ${ex.fee}, et vous touchez ${ex.amb}. Pendant ${s.ambassador.months} mois.`, `On a 10 purchase with ${ex.fee} in fees, the person who used your code pays ${ex.buyerFee} in fees instead of ${ex.fee}, and you get ${ex.amb}. For ${s.ambassador.months} months.`),
            t(`Votre code personnalisé (ex. JOJO) : ${s.ambassador.buyerFeeDiscountPct} % de frais en moins pour ceux qui l'utilisent.`, `Your own custom code (e.g. JOJO): ${s.ambassador.buyerFeeDiscountPct}% lower fees for those who use it.`),
            t(`Statistiques réelles, versement en crypto après ${s.holdDays} jours (délai de remboursement).`, `Real statistics, paid in crypto after ${s.holdDays} days (refund window).`),
          ]}
          application={app("AMBASSADOR")}
          full={false}
          enabled={s.enabled}
          onApply={() => setForm("AMBASSADOR")}
          onChange={load}
          benefit={(a) => t(`${s.ambassador.feePct} % des frais de chaque achat venu de votre code, jusqu'au ${date(a.benefitsUntil!)}.`, `${s.ambassador.feePct}% of the fees on every purchase from your code, until ${date(a.benefitsUntil!)}.`)}
        />
      </div>

      {form && (
        <ApplyForm
          track={form}
          proofCode={data.proofCode}
          onCancel={() => setForm(null)}
          onDone={async () => {
            setForm(null);
            toast(t("Candidature envoyée. L'équipe vous répond ici (et par e-mail si votre adresse est vérifiée).", "Application sent. The team will answer here (and by e-mail if your address is verified)."), "success");
            await load();
          }}
        />
      )}

      {data.referral && <AmbassadorPanel discount={feeCut} referral={data.referral} holdDays={s.holdDays} wallet={nav.info.user?.wallet ?? null} onChange={load} />}

      <RedeemCard redeem={data.redeem} discount={feeCut} onChange={load} />

      <Card className="p-5">
        <h2 className="mb-3 text-sm font-semibold">{t("Règles du programme", "Program rules")}</h2>
        <Rules />
      </Card>
    </div>
  );
}

function TrackCard(props: {
  icon: typeof Award;
  title: string;
  perks: string[];
  extra?: React.ReactNode;
  application: Application | undefined;
  full: boolean;
  enabled: boolean;
  onApply(): void;
  onChange(): Promise<void>;
  benefit(a: Application): string;
}) {
  const { icon: Icon, application: a } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reapply = a?.status === "REJECTED" && a.canReapplyAt && new Date(a.canReapplyAt) > new Date();
  const canApply = props.enabled && !props.full && (!a || a.status === "WITHDRAWN" || (a.status === "REJECTED" && !reapply));
  return (
    <Card className="flex flex-col p-5">
      <div className="flex items-center gap-2">
        <Icon className="size-5" aria-hidden />
        <h2 className="text-lg font-semibold">{props.title}</h2>
        {a?.status === "ACCEPTED" && <Badge tone="solid"><Check className="size-3" aria-hidden /> {t("Membre", "Member")}</Badge>}
        {a?.status === "PENDING" && <Badge tone="dashed">{t("En attente", "Pending")}</Badge>}
      </div>
      <ul className="mt-4 flex flex-1 flex-col gap-2 text-sm">
        {props.perks.map((p) => (
          <li key={p} className="flex gap-2">
            <Check className="mt-0.5 size-4 shrink-0" aria-hidden /> <span>{p}</span>
          </li>
        ))}
      </ul>
      {props.extra}
      <div className="mt-5 border-t border-line-soft pt-4 text-sm">
        {a?.status === "ACCEPTED" && a.benefitsUntil && <p className="font-medium">{props.benefit(a)}</p>}
        {a?.status === "PENDING" && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">{t(`Candidature envoyée le ${date(a.createdAt)}.`, `Application sent on ${date(a.createdAt)}.`)}</span>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={async () => {
                if (!window.confirm(t("Retirer votre candidature ?", "Withdraw your application?"))) return;
                setBusy(true);
                try {
                  await call("program:withdraw", { track: a.track });
                  await props.onChange();
                } catch (e) {
                  setError(errorText(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t("Retirer", "Withdraw")}
            </Button>
          </div>
        )}
        {a?.status === "REJECTED" && (
          <p className="mb-3 text-muted-foreground">
            {t("Candidature non retenue.", "Application not accepted.")} {a.reviewNote && <>{t("Motif :", "Reason:")} {a.reviewNote}. </>}
            {reapply && a.canReapplyAt && t(`Nouvelle candidature possible à partir du ${date(a.canReapplyAt)}.`, `You can apply again from ${date(a.canReapplyAt)}.`)}
          </p>
        )}
        {canApply && (
          <Button onClick={props.onApply}>
            <Send className="size-4" aria-hidden /> {t("Candidater", "Apply")}
          </Button>
        )}
        {props.full && !a && <p className="font-medium">{t("Toutes les places sont prises.", "All seats are taken.")}</p>}
        {error && <p className="mt-2 text-xs font-semibold">{error}</p>}
      </div>
    </Card>
  );
}

function ApplyForm({ track, proofCode, onCancel, onDone }: { track: Track; proofCode: string; onCancel(): void; onDone(): Promise<void> }) {
  const toast = useToast();
  const [contact, setContact] = useState("");
  const [links, setLinks] = useState(["", "", ""]);
  const [audience, setAudience] = useState("");
  const [languages, setLanguages] = useState<string[]>([lang()]);
  const [message, setMessage] = useState("");
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const filled = links.map((l) => l.trim()).filter(Boolean);
  const badLink = filled.find((l) => !/^https:\/\/[^\s/]+\.[^\s]+$/i.test(l));
  const missing = [
    !filled.length && t("au moins un lien", "at least one link"),
    badLink && t(`lien invalide (https://… attendu) : ${badLink}`, `invalid link (https://… expected): ${badLink}`),
    !languages.length && t("une langue", "a language"),
    contact.trim().length < 3 && t("un moyen de vous contacter", "a way to contact you"),
    message.trim().length < 20 && t("une présentation (20 caractères minimum)", "an introduction (20 characters minimum)"),
    !accept && t("l'acceptation des règles", "accepting the rules"),
  ].filter(Boolean) as string[];

  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      await call("program:apply", {
        track,
        links: filled,
        audience: audience.trim() ? Math.max(0, Math.floor(Number(audience.replace(/\s/g, "")) || 0)) : null,
        languages,
        message: message.trim(),
        contact: contact.trim(),
        acceptTerms: accept,
      });
      await onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-5">
      <h2 className="mb-1 text-lg font-semibold">{track === "CREATOR" ? t("Candidature : créateur fondateur", "Application: founding creator") : t("Candidature : ambassadeur", "Application: ambassador")}</h2>
      <p className="mb-5 text-sm text-muted-foreground">
        {track === "CREATOR"
          ? t("Montrez ce que vous faites : vos modèles (Hugging Face, GitHub), une démo, un site.", "Show what you do: your models (Hugging Face, GitHub), a demo, a website.")
          : t("Montrez où vous publiez : chaîne, compte, blog, communauté.", "Show where you publish: channel, account, blog, community.")}
      </p>
      <div className="flex flex-col gap-4">
        <Field label={t("Vos liens (https)", "Your links (https)")} hint={t("Le premier est obligatoire.", "The first one is required.")}>
          <div className="flex flex-col gap-2">
            {links.map((l, i) => (
              <Input key={i} value={l} maxLength={300} placeholder={i === 0 ? (track === "CREATOR" ? "https://huggingface.co/…" : "https://www.youtube.com/@…") : t("Facultatif", "Optional")} onChange={(e) => setLinks((v) => v.map((x, j) => (j === i ? e.target.value : x)))} />
            ))}
          </div>
        </Field>
        <div className="border border-foreground p-4 text-sm">
          <p className="font-medium">{t("Prouvez que ces comptes sont à vous", "Prove these accounts are yours")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t("Ajoutez ce code dans la bio ou la description d'un de vos liens, puis envoyez. L'équipe le vérifie ; vous pourrez le retirer après la réponse.", "Add this code to the bio or description of one of your links, then send. The team checks it; you can remove it after the answer.")}</p>
          <div className="mt-2 flex items-center gap-2">
            <code className="border border-line-soft px-2 py-1 font-mono">{proofCode}</code>
            <Button size="sm" variant="outline" onClick={async () => { await copy(proofCode); toast(t("Copié.", "Copied."), "success"); }}><Copy className="size-3.5" aria-hidden /> {t("Copier", "Copy")}</Button>
          </div>
        </div>
        <Field label={t("Comment vous contacter", "How to reach you")} hint={t("E-mail, Discord ou Telegram : seule l'équipe le voit.", "E-mail, Discord or Telegram: only the team sees it.")}>
          <Input value={contact} maxLength={120} placeholder={t("vous@exemple.com ou @pseudo", "you@example.com or @handle")} onChange={(e) => setContact(e.target.value)} />
        </Field>
        <Field label={t("Nombre d'abonnés ou d'utilisateurs (facultatif)", "Followers or users (optional)")} hint={t("Déclaratif : l'équipe vérifie avec vos liens.", "Self-declared: the team checks with your links.")}>
          <Input value={audience} inputMode="numeric" maxLength={13} className="w-48" onChange={(e) => setAudience(e.target.value.replace(/[^\d\s]/g, ""))} />
        </Field>
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">{t("Langues de vos contenus", "Languages of your content")}</span>
          <div className="flex flex-wrap gap-2">
            {LANGS.map(([code, fr, en]) => {
              const on = languages.includes(code);
              return (
                <button key={code} type="button" onClick={() => setLanguages((v) => (on ? v.filter((x) => x !== code) : [...v, code]))} className={`h-8 border border-foreground px-3 text-xs ${on ? "bg-foreground text-background" : "hover:bg-muted"}`}>
                  {t(fr, en)}
                </button>
              );
            })}
          </div>
        </div>
        <Field label={t("Présentez-vous", "Introduce yourself")} hint={`${message.length} / 1500`}>
          <Textarea
            value={message}
            maxLength={1500}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={track === "CREATOR" ? t("Quelles IA comptez-vous publier ? Pour qui ?", "Which AIs do you plan to publish? For whom?") : t("De quoi parlent vos contenus ? Comment présenteriez-vous ai_Reveal ?", "What is your content about? How would you present ai_Reveal?")}
          />
        </Field>
        <div className="border border-line-soft p-4">
          <Rules />
          <label className="mt-3 flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} className="size-4 accent-[var(--foreground)]" />
            {t("J'accepte les règles du programme", "I accept the program rules")}
          </label>
        </div>
        {missing.length > 0 && <p className="text-xs text-muted-foreground">{t("À compléter :", "To complete:")} {missing.join(", ")}.</p>}
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex gap-2">
          <Button disabled={busy || missing.length > 0} onClick={() => void submit()}>
            <Send className="size-4" aria-hidden /> {busy ? t("Envoi…", "Sending…") : t("Envoyer ma candidature", "Send my application")}
          </Button>
          <Button variant="outline" onClick={onCancel}>{t("Annuler", "Cancel")}</Button>
        </div>
      </div>
    </Card>
  );
}

function Rules() {
  return (
    <ul className="flex list-disc flex-col gap-1.5 pl-5 text-xs leading-relaxed">
      <li>{t("Indiquez clairement « Publicité » ou « Collaboration commerciale » sur chaque contenu qui parle d'ai_Reveal (obligatoire en France).", "Clearly label every piece of content about ai_Reveal as \"Ad\" or \"Paid partnership\" (mandatory in France).")}</li>
      <li>{t("Présentez ai_Reveal comme une boutique d'IA qui tournent sur le PC. Ne promettez aucun gain et ne le présentez pas comme un investissement ou un produit crypto.", "Present ai_Reveal as a store of AIs that run on the PC. Promise no earnings and do not present it as an investment or a crypto product.")}</li>
      <li>{t("Pas de spam, de faux comptes ni d'achats avec votre propre code : les commissions concernées sont annulées.", "No spam, fake accounts or purchases with your own code: the related commissions are cancelled.")}</li>
      <li>{t("Les IA des créateurs fondateurs passent la même vérification automatique que toutes les autres.", "Founding creators' AIs go through the same automatic verification as all others.")}</li>
      <li>{t("Les avantages peuvent être retirés en cas de non-respect. Les commissions sont versées en crypto sur votre wallet, après le délai de remboursement.", "Benefits can be withdrawn if the rules are broken. Commissions are paid in crypto to your wallet, after the refund window.")}</li>
    </ul>
  );
}

function AmbassadorPanel({ discount, referral: r, holdDays, wallet, onChange }: { discount: string; referral: NonNullable<Overview["referral"]>; holdDays: number; wallet: string | null; onChange(): Promise<void> }) {
  const toast = useToast();
  const [code, setCode] = useState(r.code);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currencies = Object.entries(r.totals);
  const kit = [
    t(`Publicité. J'utilise ai_Reveal pour faire tourner des IA directement sur mon PC : pas d'abonnement cloud, mes conversations restent chez moi. Code ${r.code} (${discount}) : ${r.link}`, `Ad. I use ai_Reveal to run AIs right on my PC: no cloud subscription, my conversations stay with me. Code ${r.code} (${discount}): ${r.link}`),
    t(`Collaboration commerciale avec ai_Reveal.\nDes IA vérifiées qui s'installent en un clic et fonctionnent même hors ligne.\nTéléchargez l'app : ${r.link}\nNouveau compte ? Entrez le code ${r.code} dans l'onglet « Programme créateur » : ${discount} sur vos achats.`, `Paid partnership with ai_Reveal.\nVerified AIs that install in one click and even work offline.\nGet the app: ${r.link}\nNew account? Enter code ${r.code} in the "Creator program" tab: ${discount} on your purchases.`),
    t(`Publicité. Vous créez des IA ? ai_Reveal vous permet de les publier et de les vendre, vérifiées et signées automatiquement. ${r.link}`, `Ad. Do you build AIs? ai_Reveal lets you publish and sell them, verified and signed automatically. ${r.link}`),
  ];
  const doCopy = async (text: string) => {
    await copy(text);
    toast(t("Copié.", "Copied."), "success");
  };
  return (
    <Card className="p-5">
      <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold"><Users className="size-5" aria-hidden /> {t("Votre espace ambassadeur", "Your ambassador space")}</h2>
      <div className="grid grid-cols-[1fr_auto] items-end gap-3">
        <Field label={t("Votre lien", "Your link")}>
          <Input readOnly value={r.link} className="font-mono text-xs" />
        </Field>
        <Button variant="outline" onClick={() => void doCopy(r.link)}><Copy className="size-4" aria-hidden /> {t("Copier", "Copy")}</Button>
        <Field label={t("Votre code", "Your code")}>
          <Input value={code} maxLength={16} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} className="font-mono" />
        </Field>
        <Button
          variant="outline"
          disabled={busy || code === r.code || code.length < 4}
          onClick={async () => {
            if (!window.confirm(t(`Remplacer ${r.code} par ${code} ? Les liens déjà partagés avec l'ancien code ne fonctionneront plus.`, `Replace ${r.code} with ${code}? Links already shared with the old code will stop working.`))) return;
            setBusy(true);
            setError(null);
            try {
              await call("program:code", { code });
              toast(t("Code enregistré.", "Code saved."), "success");
              await onChange();
            } catch (e) {
              setError(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {t("Enregistrer", "Save")}
        </Button>
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground">{t("4 à 16 lettres ou chiffres. Changer de code désactive l'ancien lien.", "4 to 16 letters or digits. Changing the code disables the old link.")}</p>
      {error && <p className="mt-2 text-xs font-semibold">{error}</p>}

      <dl className="mt-6 grid grid-cols-4 gap-3">
        {[
          [t("Clics sur le lien", "Link clicks"), r.clicks],
          [t("Inscriptions", "Sign-ups"), r.signups],
          [t("Créateurs amenés", "Creators brought"), r.creators],
          [t("Achats", "Purchases"), r.conversions],
        ].map(([label, value]) => (
          <div key={label as string} className="border border-foreground p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{num(value as number)}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-4 text-sm">
        <h3 className="mb-2 font-medium">{t("Vos commissions", "Your commissions")}</h3>
        {currencies.length === 0 ? (
          <p className="text-muted-foreground">{t("Aucune commission pour l'instant.", "No commissions yet.")}</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr><th className="py-1">{t("Devise", "Currency")}</th><th>{t("En attente", "Pending")}</th><th>{t("Disponible", "Available")}</th><th>{t("Versé", "Paid")}</th></tr>
            </thead>
            <tbody>
              {currencies.map(([cur, v]) => (
                <tr key={cur} className="border-t border-line-soft tabular-nums">
                  <td className="py-1.5 font-medium">{cur}</td>
                  <td>{money(v.PENDING ?? "0", cur)}</td>
                  <td>{money(v.AVAILABLE ?? "0", cur)}</td>
                  <td>{money(v.PAID ?? "0", cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          {t(`Une commission devient disponible ${holdDays} jours après l'achat (délai de remboursement), puis l'équipe la verse sur votre wallet`, `A commission becomes available ${holdDays} days after the purchase (refund window), then the team pays it to your wallet`)}
          {wallet ? ` ${wallet.slice(0, 6)}…${wallet.slice(-6)}.` : "."}
        </p>
      </div>

      <div className="mt-6">
        <h3 className="mb-2 text-sm font-medium">{t("Textes prêts à publier", "Ready-to-post texts")}</h3>
        <div className="flex flex-col gap-2">
          {kit.map((k) => (
            <div key={k} className="flex items-start gap-3 border border-line-soft p-3">
              <p className="flex-1 whitespace-pre-line text-xs leading-relaxed">{k}</p>
              <Button size="sm" variant="outline" onClick={() => void doCopy(k)}><Copy className="size-3.5" aria-hidden /> {t("Copier", "Copy")}</Button>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

export function RedeemCard({ redeem, discount, onChange }: { redeem: Overview["redeem"]; discount: string; onChange(): Promise<void> }) {
  const toast = useToast();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (redeem.alreadyReferred) {
    return (
      <Card className="flex items-center gap-2 p-4 text-sm">
        <Gift className="size-4" aria-hidden /> {t(`Code enregistré : ${discount} sur vos achats tant que le créateur est ambassadeur.`, `Code saved: ${discount} on your purchases while the creator is an ambassador.`)}
      </Card>
    );
  }
  if (!redeem.allowed) return null;
  return (
    <Card className="p-5">
      <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold"><Gift className="size-4" aria-hidden /> {t("Vous avez un code ?", "Got a code?")}</h2>
      <p className="mb-3 text-xs text-muted-foreground">{t(`Quelqu'un vous a fait découvrir ai_Reveal ? Entrez son code dans les ${redeem.days} jours après votre inscription, avant votre premier achat : ${discount} sur vos achats.`, `Someone introduced you to ai_Reveal? Enter their code within ${redeem.days} days of signing up, before your first purchase: ${discount} on your purchases.`)}</p>
      <div className="flex gap-2">
        <Input value={code} maxLength={16} placeholder="JOJO" onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} className="w-56 font-mono" />
        <Button
          variant="outline"
          disabled={busy || code.length < 4}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await call("program:redeem", { code });
              toast(t("Code enregistré. Merci !", "Code saved. Thanks!"), "success");
              await onChange();
            } catch (e) {
              setError(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {t("Valider", "Confirm")}
        </Button>
      </div>
      {error && <p className="mt-2 text-xs font-semibold">{error}</p>}
    </Card>
  );
}
