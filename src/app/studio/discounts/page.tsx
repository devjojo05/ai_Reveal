import { db } from "@/server/db";
import { requireCreatorPage } from "@/server/studio/current";
import { getDictionary } from "@/i18n/server";
import { dateFmt, money } from "@/lib/format";
import { CURRENCIES } from "@/lib/money";
import { ActionButton, ApiForm } from "@/components/forms/api-form";
import { Badge, Field, Input } from "@/components/ui/primitives";
import { Empty, PageHeader, Section, Select, Table } from "@/components/ui/kit";

export default async function DiscountsPage() {
  const { creator } = await requireCreatorPage("/studio/discounts");
  const [{ t, locale }, codes, products] = await Promise.all([
    getDictionary(),
    db.discountCode.findMany({ where: { creatorId: creator.id }, orderBy: { createdAt: "desc" }, include: { product: { select: { name: true } } } }),
    db.product.findMany({ where: { creatorId: creator.id }, select: { id: true, name: true } }),
  ]);
  const S = t.studio;
  return (
    <div>
      <PageHeader title={S.nav.discounts} />
      <Section title={S.nav.discounts}>
        {codes.length === 0 ? (
          <Empty>{S.noDiscounts}</Empty>
        ) : (
          <Table head={[S.code, S.percent, S.product, S.redemptions, S.endsAt, ""]}>
            {codes.map((c) => (
              <tr key={c.id}>
                <td className="font-mono">{c.code} {c.autoApply && <Badge variant="primary">auto</Badge>}</td>
                <td className="tabular-nums">{c.percentBps != null ? `${c.percentBps / 100} %` : money(c.amountOff ?? 0n, c.currency ?? "USDC", locale)}</td>
                <td className="text-muted-foreground">{c.product?.name ?? S.allProducts}</td>
                <td className="tabular-nums">{c.redemptions}{c.maxRedemptions ? ` / ${c.maxRedemptions}` : ""}</td>
                <td className="text-muted-foreground">{c.endsAt ? dateFmt(c.endsAt, locale, "short") : "—"}</td>
                <td>
                  <ActionButton
                    endpoint={`/api/v1/studio/discounts/${c.id}`}
                    method="PATCH"
                    body={{
                      code: c.code, productId: c.productId, percent: c.percentBps != null ? c.percentBps / 100 : null,
                      amountOff: c.amountOff != null ? (Number(c.amountOff) / 10 ** (CURRENCIES[c.currency as keyof typeof CURRENCIES]?.decimals ?? 2)).toString() : null,
                      currency: c.currency, maxRedemptions: c.maxRedemptions, autoApply: c.autoApply,
                      startsAt: c.startsAt, endsAt: c.endsAt, active: !c.active,
                    }}
                    label={c.active ? "Désactiver" : "Activer"}
                    variant="ghost"
                  />
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
      <Section title={S.newDiscount}>
        <ApiForm endpoint="/api/v1/studio/discounts" submitLabel={S.create} resetOnSuccess>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label={S.code} htmlFor="code"><Input id="code" name="code" required pattern="[A-Za-z0-9_-]{3,30}" className="uppercase" /></Field>
            <Field label={S.percent} htmlFor="percent"><Input id="percent" name="percent" type="number" min={1} max={100} step="0.01" data-type="number" /></Field>
            <Field label={S.amountOff} htmlFor="amountOff"><Input id="amountOff" name="amountOff" inputMode="decimal" data-type="nullable" /></Field>
            <Field label={S.currency} htmlFor="currency">
              <Select id="currency" name="currency" data-type="nullable" defaultValue="">
                <option value="">—</option>
                {(["USDC", "SOL"] as const).map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </Field>
            <Field label={S.product} htmlFor="productId">
              <Select id="productId" name="productId" data-type="nullable" defaultValue="">
                <option value="">{S.allProducts}</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
            <Field label={S.maxRedemptions} htmlFor="maxRedemptions"><Input id="maxRedemptions" name="maxRedemptions" type="number" min={1} data-type="int" /></Field>
            <Field label={S.startsAt} htmlFor="startsAt"><Input id="startsAt" name="startsAt" type="date" data-type="nullable" /></Field>
            <Field label={S.endsAt} htmlFor="endsAt"><Input id="endsAt" name="endsAt" type="date" data-type="nullable" /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="autoApply" className="size-4 accent-[var(--primary)]" /> {S.autoApply}
          </label>
        </ApiForm>
      </Section>
    </div>
  );
}
