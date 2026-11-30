import { useCallback, useEffect, useState } from "react";
import { Copy, Megaphone, Pencil, Plus, Tag, Ticket, Upload } from "lucide-react";
import type { Nav } from "../App";
import { call, copy, date, errorText, num } from "../lib";
import { Alert, Badge, Button, Card, Field, Input, PageTitle, Select } from "../ui";
import { lang, t } from "../i18n";
import { useToast } from "../toast";
import { RedeemCard, type Overview } from "./Program";

interface Discount {
  id: string;
  code: string;
  productId: string | null;
  productName: string | null;
  percent: number | null;
  amountOff: string | null;
  currency: "USDC" | "SOL" | null;
  maxRedemptions: number | null;
  redemptions: number;
  autoApply: boolean;
  startsAt: string | null;
  endsAt: string | null;
  active: boolean;
}

interface MyProduct { id: string; name: string }

interface Draft {
  id?: string;
  code: string;
  productId: string;
  percent: string;
  amountOff: string | null;
  currency: "USDC" | "SOL" | null;
  maxRedemptions: string;
  startsAt: string | null;
  endsAt: string;
  autoApply: boolean;
  active: boolean;
}

const emptyDraft = (): Draft => ({ code: "", productId: "", percent: "10", amountOff: null, currency: null, maxRedemptions: "", startsAt: null, endsAt: "", autoApply: false, active: true });
const pctText = (n: number) => `-${n.toLocaleString(lang() === "fr" ? "fr-FR" : "en-US")}${lang() === "fr" ? " %" : "%"}`;

function AmbassadorCode({ nav, data, onChange }: { nav: Nav; data: Overview | null; onChange(): Promise<void> }) {
  const toast = useToast();
  const r = data?.referral ?? null;
  const [code, setCode] = useState(r?.code ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setCode(r?.code ?? ""), [r?.code]);
  const cut = data ? data.settings.ambassador.buyerFeeDiscountPct : 50;

  if (!r) {
    return (
      <Card className="p-5">
        <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold"><Megaphone className="size-4" aria-hidden /> {t("Code ambassadeur", "Ambassador code")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(`Les ambassadeurs ont un code à partager : ${cut} % de frais en moins pour ceux qui l'utilisent, et une part de leurs achats pour vous.`, `Ambassadors get a code to share: ${cut}% lower fees for those who use it, and a share of their purchases for you.`)}
        </p>
        <Button size="sm" variant="outline" className="mt-3" onClick={() => nav.go({ name: "program" })}>{t("Devenir ambassadeur", "Become an ambassador")}</Button>
      </Card>
    );
  }

  const save = async () => {
    if (!window.confirm(t(`Remplacer ${r.code} par ${code} ? Les liens déjà partagés avec l'ancien code ne marcheront plus.`, `Replace ${r.code} with ${code}? Links already shared with the old code will stop working.`))) return;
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
  };

  return (
    <Card className="p-5">
      <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold"><Megaphone className="size-4" aria-hidden /> {t("Votre code ambassadeur", "Your ambassador code")}</h2>
      <div className="flex flex-wrap items-center gap-3">
        <span className="border-2 border-foreground px-4 py-2 font-mono text-2xl font-semibold tracking-wider">{r.code}</span>
        <Button size="sm" variant="outline" onClick={async () => { await copy(r.code); toast(t("Code copié.", "Code copied."), "success"); }}><Copy className="size-3.5" aria-hidden /> {t("Copier le code", "Copy code")}</Button>
        <Button size="sm" variant="outline" onClick={async () => { await copy(r.link); toast(t("Lien copié.", "Link copied."), "success"); }}><Copy className="size-3.5" aria-hidden /> {t("Copier le lien", "Copy link")}</Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {t(`${cut} % de frais en moins pour ceux qui l'utilisent.`, `${cut}% lower fees for those who use it.`)} {num(r.clicks)} {t("clics", "clicks")} · {num(r.signups)} {t("inscriptions", "sign-ups")} · {num(r.conversions)} {t("achats", "purchases")}
      </p>
      <div className="mt-4 flex items-end gap-2">
        <Field label={t("Changer de code", "Change code")} hint={t("4 à 16 lettres ou chiffres. 5 changements par jour au plus.", "4 to 16 letters or digits. At most 5 changes a day.")}>
          <Input value={code} maxLength={16} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} className="w-56 font-mono" />
        </Field>
        <Button className="mb-5" disabled={busy || code === r.code || code.length < 4} onClick={() => void save()}>{t("Enregistrer", "Save")}</Button>
      </div>
      {error && <p className="text-xs font-semibold">{error}</p>}
      <button className="mt-1 text-xs underline underline-offset-2" onClick={() => nav.go({ name: "program" })}>{t("Commissions et textes à publier : Programme créateur", "Commissions and ready-made posts: Creator program")}</button>
    </Card>
  );
}

function DiscountForm({ draft, products, onCancel, onSaved }: { draft: Draft; products: MyProduct[]; onCancel(): void; onSaved(): Promise<void> }) {
  const toast = useToast();
  const [d, setD] = useState(draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const percent = Number(d.percent);
  const valid = /^[A-Z0-9_-]{3,30}$/.test(d.code) && (d.amountOff !== null || (percent >= 1 && percent <= 100));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await call("codes:save", {
        ...(d.id ? { id: d.id } : {}),
        code: d.code,
        productId: d.productId || null,
        percent: d.amountOff !== null ? null : percent,
        amountOff: d.amountOff,
        currency: d.amountOff !== null ? d.currency : null,
        maxRedemptions: d.maxRedemptions ? Number(d.maxRedemptions) : null,
        startsAt: d.startsAt,
        endsAt: d.endsAt ? new Date(`${d.endsAt}T23:59:59`).toISOString() : null,
        autoApply: d.autoApply,
        active: d.active,
      });
      toast(t("Code promo enregistré.", "Promo code saved."), "success");
      await onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-4 border border-foreground p-4">
      <div className="grid grid-cols-2 gap-x-4">
        <Field label={t("Code", "Code")} hint={t("3 à 30 lettres, chiffres, - ou _", "3 to 30 letters, digits, - or _")}>
          <Input value={d.code} maxLength={30} placeholder="BIENVENUE" onChange={(e) => set("code", e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))} className="font-mono" autoFocus />
        </Field>
        <Field label={t("Pour quelle IA ?", "For which AI?")}>
          <Select value={d.productId} onChange={(e) => set("productId", e.target.value)}>
            <option value="">{t("Toutes mes IA", "All my AIs")}</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        {d.amountOff !== null ? (
          <Field label={t("Réduction", "Discount")}>
            <Input readOnly value={`${d.amountOff} ${d.currency ?? ""}`} />
          </Field>
        ) : (
          <Field label={t("Réduction (%)", "Discount (%)")}>
            <Input type="number" min={1} max={100} value={d.percent} onChange={(e) => set("percent", e.target.value)} />
          </Field>
        )}
        <Field label={t("Utilisations au plus", "Maximum uses")} hint={t("Vide : sans limite", "Empty: no limit")}>
          <Input type="number" min={1} value={d.maxRedemptions} onChange={(e) => set("maxRedemptions", e.target.value)} />
        </Field>
        <Field label={t("Valable jusqu'au", "Valid until")} hint={t("Vide : sans date de fin", "Empty: no end date")}>
          <Input type="date" value={d.endsAt} onChange={(e) => set("endsAt", e.target.value)} />
        </Field>
        <div className="flex flex-col justify-center gap-2 pb-4 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4" checked={d.active} onChange={(e) => set("active", e.target.checked)} /> {t("Actif", "Active")}</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4" checked={d.autoApply} onChange={(e) => set("autoApply", e.target.checked)} /> {t("Appliqué à tout le monde, sans saisir le code", "Applied to everyone, no code needed")}</label>
        </div>
      </div>
      {error && <p className="mb-2 text-xs font-semibold">{error}</p>}
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || !valid} onClick={() => void save()}>{d.id ? t("Enregistrer", "Save") : t("Créer le code", "Create code")}</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>{t("Annuler", "Cancel")}</Button>
      </div>
    </div>
  );
}

function PromoCodes({ nav }: { nav: Nav }) {
  const toast = useToast();
  const isCreator = Boolean(nav.info.user?.roles.includes("CREATOR"));
  const [list, setList] = useState<Discount[] | null>(null);
  const [products, setProducts] = useState<MyProduct[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setList(await call<Discount[]>("codes:list"));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    if (!isCreator) return;
    void load();
    call<MyProduct[]>("studio:products").then(setProducts, () => undefined);
  }, [isCreator, load]);

  if (!isCreator) {
    return (
      <Card className="p-5">
        <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold"><Tag className="size-4" aria-hidden /> {t("Codes promo de vos IA", "Promo codes for your AIs")}</h2>
        <p className="text-sm text-muted-foreground">{t("Dès que vous publiez une IA, vous pouvez créer ici des codes de réduction à donner à vos clients.", "As soon as you publish an AI, you can create discount codes here to give your customers.")}</p>
        <Button size="sm" variant="outline" className="mt-3" onClick={() => nav.go({ name: "publish" })}><Upload className="size-3.5" aria-hidden /> {t("Publier une IA", "Publish an AI")}</Button>
      </Card>
    );
  }

  const status = (c: Discount) => {
    if (!c.active) return t("Désactivé", "Off");
    if (c.endsAt && new Date(c.endsAt) < new Date()) return t("Expiré", "Expired");
    if (c.maxRedemptions != null && c.redemptions >= c.maxRedemptions) return t("Épuisé", "Used up");
    return t("Actif", "Active");
  };
  const toDraft = (c: Discount): Draft => ({
    id: c.id, code: c.code, productId: c.productId ?? "", percent: c.percent != null ? String(c.percent) : "10", amountOff: c.amountOff, currency: c.currency,
    maxRedemptions: c.maxRedemptions != null ? String(c.maxRedemptions) : "", startsAt: c.startsAt, endsAt: c.endsAt ? c.endsAt.slice(0, 10) : "", autoApply: c.autoApply, active: c.active,
  });
  const toggle = async (c: Discount) => {
    try {
      const d = toDraft(c);
      await call("codes:save", { id: c.id, code: c.code, productId: c.productId, percent: c.percent, amountOff: c.amountOff, currency: c.amountOff ? c.currency : null, maxRedemptions: c.maxRedemptions, startsAt: c.startsAt, endsAt: c.endsAt, autoApply: d.autoApply, active: !c.active });
      toast(c.active ? t("Code désactivé.", "Code turned off.") : t("Code réactivé.", "Code turned back on."), "success");
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Tag className="size-4" aria-hidden /> {t("Codes promo de vos IA", "Promo codes for your AIs")}</h2>
        {!draft && <Button size="sm" onClick={() => setDraft(emptyDraft())}><Plus className="size-3.5" aria-hidden /> {t("Nouveau code", "New code")}</Button>}
      </div>
      <p className="mb-4 text-xs text-muted-foreground">{t("Vos clients entrent le code sur la fiche de l'IA, juste avant d'acheter. La réduction est prise sur votre prix.", "Your customers enter the code on the AI's page, right before buying. The discount comes off your price.")}</p>
      {error && <Alert tone="danger">{error}</Alert>}
      {draft && <DiscountForm key={draft.id ?? "new"} draft={draft} products={products} onCancel={() => setDraft(null)} onSaved={async () => { setDraft(null); await load(); }} />}
      {list && list.length === 0 && !draft && <p className="text-sm text-muted-foreground">{t("Aucun code pour l'instant.", "No codes yet.")}</p>}
      <ul className="flex flex-col divide-y divide-line-soft">
        {list?.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
            <span className="w-40 truncate font-mono font-semibold">{c.code}</span>
            <span className="tabular-nums">{c.percent != null ? pctText(c.percent) : `-${c.amountOff} ${c.currency}`}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {c.productName ?? t("toutes vos IA", "all your AIs")} · {t(`utilisé ${c.redemptions} fois`, `used ${c.redemptions} times`)}{c.maxRedemptions != null ? ` / ${c.maxRedemptions}` : ""}{c.endsAt ? ` · ${t("jusqu'au", "until")} ${date(c.endsAt)}` : ""}{c.autoApply ? ` · ${t("automatique", "automatic")}` : ""}
            </span>
            <Badge tone={status(c) === t("Actif", "Active") ? "solid" : "dashed"}>{status(c)}</Badge>
            <button title={t("Copier", "Copy")} className="p-1 hover:bg-muted" onClick={async () => { await copy(c.code); toast(t("Code copié.", "Code copied."), "success"); }}><Copy className="size-3.5" aria-hidden /></button>
            <button title={t("Modifier", "Edit")} className="p-1 hover:bg-muted" onClick={() => setDraft(toDraft(c))}><Pencil className="size-3.5" aria-hidden /></button>
            <Button size="sm" variant="outline" onClick={() => void toggle(c)}>{c.active ? t("Désactiver", "Turn off") : t("Réactiver", "Turn on")}</Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function Codes({ nav }: { nav: Nav }) {
  const [data, setData] = useState<Overview | null>(null);
  const load = useCallback(async () => {
    setData(await call<Overview>("program:get").catch(() => null));
  }, []);
  useEffect(() => void load(), [load]);
  const cut = data ? data.settings.ambassador.buyerFeeDiscountPct : 50;
  const feeCut = t(`${cut} % de frais en moins`, `${cut}% lower fees`);
  return (
    <div className="fade-in flex flex-col gap-6">
      <PageTitle title={t("Mes codes", "My codes")} subtitle={t("Votre code d'ambassadeur et les codes promo de vos IA, au même endroit.", "Your ambassador code and your AIs' promo codes, in one place.")} />
      <AmbassadorCode nav={nav} data={data} onChange={load} />
      <PromoCodes nav={nav} />
      {data && <RedeemCard redeem={data.redeem} discount={feeCut} onChange={load} />}
      <p className="flex items-center gap-2 text-xs text-muted-foreground"><Ticket className="size-3.5" aria-hidden /> {t("Un code promo d'un créateur se saisit sur la fiche de son IA, au moment d'acheter.", "A creator's promo code is entered on their AI's page, when buying.")}</p>
    </div>
  );
}
