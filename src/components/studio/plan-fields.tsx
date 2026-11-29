import type { Plan } from "@prisma/client";
import type { Dictionary } from "@/i18n";
import { CURRENCIES } from "@/lib/money";
import { Field, Input } from "@/components/ui/primitives";
import { Select, Textarea } from "@/components/ui/kit";

const toDecimal = (amount: bigint, currency: string) => {
  const d = CURRENCIES[currency as keyof typeof CURRENCIES]?.decimals ?? 2;
  const s = amount.toString().padStart(d + 1, "0");
  return d ? `${s.slice(0, -d)}.${s.slice(-d)}` : s;
};

/** Champs d'une offre tarifaire. Le serveur valide les règles (quota obligatoire, prix…). */
export function PlanFields({ t, p }: { t: Dictionary; p?: Plan }) {
  const S = t.studio;
  const id = (k: string) => `${p?.id ?? "new"}-${k}`;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Field label={S.name} htmlFor={id("name")}>
        <Input id={id("name")} name="name" required maxLength={60} defaultValue={p?.name} />
      </Field>
      <Field label={S.kind} htmlFor={id("kind")}>
        <Select id={id("kind")} name="kind" defaultValue={p?.kind ?? "SUBSCRIPTION"}>
          {(["SUBSCRIPTION", "ONE_TIME", "USAGE", "FREE"] as const).map((k) => <option key={k} value={k}>{t.market.models[k]}</option>)}
        </Select>
      </Field>
      <Field label={S.price} htmlFor={id("price")}>
        <Input id={id("price")} name="price" inputMode="decimal" defaultValue={p ? toDecimal(p.priceAmount, p.currency) : "0"} />
      </Field>
      <Field label={S.currency} htmlFor={id("currency")}>
        <Select id={id("currency")} name="currency" defaultValue={p?.currency ?? "USDC"}>
          {(["USDC", "SOL"] as const).map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
      </Field>
      <Field label={S.interval} htmlFor={id("interval")}>
        <Select id={id("interval")} name="interval" data-type="nullable" defaultValue={p?.interval ?? "MONTH"}>
          <option value="MONTH">{S.month}</option>
          <option value="YEAR">{S.year}</option>
        </Select>
      </Field>
      <Field label={S.requestQuota} htmlFor={id("requestQuota")}>
        <Input id={id("requestQuota")} name="requestQuota" type="number" min={1} data-type="int" defaultValue={p?.requestQuota ?? ""} />
      </Field>
      <Field label={S.trialDays} htmlFor={id("trialDays")}>
        <Input id={id("trialDays")} name="trialDays" type="number" min={0} max={90} data-type="int" defaultValue={p?.trialDays ?? 0} />
      </Field>
      <Field label={S.licenseDays} htmlFor={id("licenseDays")}>
        <Input id={id("licenseDays")} name="licenseDays" type="number" min={1} data-type="int" defaultValue={p?.licenseDays ?? ""} />
      </Field>
      <Field label={S.unitName} htmlFor={id("unitName")}>
        <Input id={id("unitName")} name="unitName" maxLength={30} defaultValue={p?.unitName ?? "requête"} />
      </Field>
      <Field label={S.minQuantity} htmlFor={id("minQuantity")}>
        <Input id={id("minQuantity")} name="minQuantity" type="number" min={1} data-type="int" defaultValue={p?.minQuantity ?? 1} />
      </Field>
      <Field label={S.includedUnits} htmlFor={id("includedUnits")}>
        <Input id={id("includedUnits")} name="includedUnits" type="number" min={0} data-type="int" defaultValue={p ? Number(p.includedUnits) : 0} />
      </Field>
      <Field label={S.seats} htmlFor={id("seats")}>
        <Input id={id("seats")} name="seats" type="number" min={1} data-type="int" defaultValue={p?.seats ?? 1} />
      </Field>
      <div className="sm:col-span-2">
        <Field label={S.planFeatures} htmlFor={id("features")}>
          <Textarea id={id("features")} name="features" data-type="list" rows={3} defaultValue={p?.features.join("\n")} />
        </Field>
      </div>
      <div className="flex flex-col gap-2 sm:col-span-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="apiAccess" defaultChecked={p?.apiAccess ?? false} className="size-4 accent-[var(--primary)]" /> {S.apiAccess}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="active" defaultChecked={p?.active ?? true} className="size-4 accent-[var(--primary)]" /> {S.activePlan}
        </label>
      </div>
    </div>
  );
}
