import type { Category, Product } from "@prisma/client";
import type { Dictionary, Locale } from "@/i18n";
import { PRODUCT_TYPES } from "@/server/catalog/catalog";
import { Field, Input } from "@/components/ui/primitives";
import { Select, Textarea } from "@/components/ui/kit";

/** Champs de présentation d'un produit (création et modification). */
export function ProductFields({ t, locale, categories, p }: { t: Dictionary; locale: Locale; categories: Category[]; p?: Product }) {
  const S = t.studio;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Field label={S.name} htmlFor="name">
        <Input id="name" name="name" required minLength={2} maxLength={80} defaultValue={p?.name} />
      </Field>
      <Field label={S.type} htmlFor="type">
        <Select id="type" name="type" defaultValue={p?.type ?? "ASSISTANT"}>
          {PRODUCT_TYPES.map((ty) => <option key={ty} value={ty}>{t.market.types[ty]}</option>)}
        </Select>
      </Field>
      <div className="md:col-span-2">
        <Field label={S.tagline} htmlFor="tagline">
          <Input id="tagline" name="tagline" required minLength={5} maxLength={160} defaultValue={p?.tagline} />
        </Field>
      </div>
      <div className="md:col-span-2">
        <Field label={S.description} htmlFor="description">
          <Textarea id="description" name="description" required minLength={20} maxLength={20000} rows={8} defaultValue={p?.description} />
        </Field>
      </div>
      <Field label={S.category} htmlFor="categoryId">
        <Select id="categoryId" name="categoryId" data-type="nullable" defaultValue={p?.categoryId ?? ""}>
          <option value="">{S.none}</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{locale === "fr" ? c.nameFr : c.nameEn}</option>)}
        </Select>
      </Field>
      <Field label={S.logoUrl} htmlFor="logoUrl">
        <Input id="logoUrl" name="logoUrl" type="url" data-type="nullable" defaultValue={p?.logoUrl ?? ""} placeholder="https://" />
      </Field>
      <Field label={S.features} htmlFor="features">
        <Textarea id="features" name="features" data-type="list" rows={4} defaultValue={p?.features.join("\n")} />
      </Field>
      <Field label={S.tags} htmlFor="tags">
        <Input id="tags" name="tags" data-type="csv" defaultValue={p?.tags.join(", ")} />
      </Field>
      <div className="md:col-span-2">
        <Field label={S.documentation} htmlFor="documentation">
          <Textarea id="documentation" name="documentation" data-type="nullable" rows={5} defaultValue={p?.documentation ?? ""} />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="demoEnabled" defaultChecked={p?.demoEnabled ?? true} className="size-4 accent-[var(--primary)]" /> {S.demoEnabled}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="apiEnabled" defaultChecked={p?.apiEnabled ?? false} className="size-4 accent-[var(--primary)]" /> {S.apiEnabled}
      </label>
    </div>
  );
}
