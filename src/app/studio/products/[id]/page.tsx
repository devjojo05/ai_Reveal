import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Circle } from "lucide-react";
import { db } from "@/server/db";
import { requireCreatorPage } from "@/server/studio/current";
import { getSetting } from "@/server/settings";
import { getDictionary } from "@/i18n/server";
import { format } from "@/i18n";
import { dateFmt, planPrice } from "@/lib/format";
import { ActionButton, ApiForm } from "@/components/forms/api-form";
import { ProductFields } from "@/components/studio/product-fields";
import { PlanFields } from "@/components/studio/plan-fields";
import { MediaEditor } from "@/components/studio/media-editor";
import { Playground } from "@/components/market/playground";
import { Alert, Badge, Field, Input } from "@/components/ui/primitives";
import { Empty, PageHeader, Section, Select, Textarea } from "@/components/ui/kit";

export default async function ProductEditor({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user, creator } = await requireCreatorPage(`/studio/products/${id}`);
  const product = await db.product.findUnique({
    where: { id },
    include: { plans: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }, versions: { orderBy: { createdAt: "desc" }, include: { connector: { select: { name: true } } } }, media: { orderBy: { sortOrder: "asc" } } },
  });
  if (!product || product.creatorId !== creator.id) notFound();
  const [{ t, locale }, categories, connectors, requireReview] = await Promise.all([
    getDictionary(),
    db.category.findMany({ orderBy: { sortOrder: "asc" } }),
    db.connector.findMany({ where: { creatorId: creator.id }, orderBy: { createdAt: "desc" } }),
    getSetting("products.require_review"),
  ]);
  const S = t.studio;
  const checks = [
    { ok: Boolean(product.activeVersionId), label: S.checkVersion },
    { ok: product.plans.some((p) => p.active), label: S.checkPlan },
  ];
  const tabs = ["info", "engine", "pricing", "media", "publish", "test"] as const;

  return (
    <div>
      <PageHeader
        title={product.name}
        badge={<Badge variant={product.status === "PUBLISHED" ? "success" : "outline"}>{S.statuses[product.status]}</Badge>}
        actions={<Link href={`/p/${product.slug}`} className="text-sm text-primary hover:underline">{S.view} →</Link>}
      />
      <nav className="mt-6 flex flex-wrap gap-2 text-sm">
        {tabs.map((tab) => <a key={tab} href={`#${tab}`} className="rounded-md border px-3 py-1.5 text-muted-foreground hover:text-foreground">{S.tabs[tab]}</a>)}
      </nav>

      <div id="info" className="scroll-mt-20">
        <Section title={S.tabs.info}>
          <ApiForm endpoint={`/api/v1/studio/products/${product.id}`} method="PATCH" submitLabel={S.save} successText={S.saved}>
            <ProductFields t={t} locale={locale} categories={categories} p={product} />
          </ApiForm>
        </Section>
      </div>

      <div id="engine" className="scroll-mt-20">
        <Section title={S.tabs.engine} description={S.versions}>
          {product.versions.length > 0 && (
            <ul className="mb-6 flex flex-col divide-y text-sm">
              {product.versions.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="font-mono">{v.version}</span>
                  <span className="text-muted-foreground">{v.connector?.name ?? "—"}</span>
                  <span className="text-xs text-muted-foreground">{dateFmt(v.createdAt, locale, "short")}</span>
                  {v.id === product.activeVersionId ? (
                    <Badge variant="success">{S.active}</Badge>
                  ) : (
                    <ActionButton endpoint={`/api/v1/studio/products/${product.id}/versions/${v.id}/activate`} label={S.activate} variant="ghost" />
                  )}
                </li>
              ))}
            </ul>
          )}
          {connectors.length === 0 ? (
            <Alert tone="info">
              {S.noConnector} <Link href="/studio/connectors" className="text-primary underline">{S.newConnector} →</Link>
            </Alert>
          ) : (
            <ApiForm endpoint={`/api/v1/studio/products/${product.id}/versions`} submitLabel={S.newVersion} resetOnSuccess extra={{ activate: true }}>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={S.versionNumber} htmlFor="version">
                  <Input id="version" name="version" required pattern="\d+\.\d+(\.\d+)?" placeholder="1.0" />
                </Field>
                <Field label={S.connector} htmlFor="connectorId">
                  <Select id="connectorId" name="connectorId">
                    {connectors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </Select>
                </Field>
                <Field label={S.changelog} htmlFor="changelog">
                  <Input id="changelog" name="changelog" maxLength={5000} />
                </Field>
              </div>
              <VersionConfigFields t={t} />
            </ApiForm>
          )}
        </Section>
      </div>

      <div id="pricing" className="scroll-mt-20">
        <Section title={S.tabs.pricing} description={`${S.quotaRule} ${S.cryptoRule}`}>
          {product.plans.map((p) => (
            <details key={p.id} className="mb-3 rounded-md border">
              <summary className="flex cursor-pointer flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <span className="font-medium">{p.name}</span>
                <span className="text-muted-foreground">{planPrice(p, t, locale)}</span>
                {!p.active && <Badge variant="outline">off</Badge>}
              </summary>
              <div className="border-t p-4">
                <ApiForm endpoint={`/api/v1/studio/products/${product.id}/plans/${p.id}`} method="PATCH" submitLabel={S.save} successText={S.saved}>
                  <PlanFields t={t} p={p} />
                </ApiForm>
              </div>
            </details>
          ))}
          <h3 className="mb-3 mt-6 text-sm font-semibold">{S.newPlan}</h3>
          <ApiForm endpoint={`/api/v1/studio/products/${product.id}/plans`} submitLabel={S.create} resetOnSuccess>
            <PlanFields t={t} />
          </ApiForm>
        </Section>
      </div>

      <div id="media" className="scroll-mt-20">
        <Section title={S.tabs.media}>
          <MediaEditor productId={product.id} initial={product.media.map((m) => ({ kind: m.kind, url: m.url, alt: m.alt ?? undefined }))} />
        </Section>
      </div>

      <div id="publish" className="scroll-mt-20">
        <Section title={S.tabs.publish} description={S.checklist}>
          <ul className="mb-4 flex flex-col gap-2 text-sm">
            {checks.map((c) => (
              <li key={c.label} className="flex items-center gap-2">
                {c.ok ? <CheckCircle2 className="size-4 text-foreground" /> : <Circle className="size-4 text-muted-foreground" />} {c.label}
              </li>
            ))}
          </ul>
          {product.status === "PENDING_REVIEW" && <Alert tone="info" className="mb-4">{S.pendingReview}</Alert>}
          {product.status === "PUBLISHED" && <Alert tone="success" className="mb-4">{S.publishedOn}</Alert>}
          {(product.status === "REJECTED" || product.status === "SUSPENDED") && product.rejectionReason && (
            <Alert tone="danger" className="mb-4">{format(S.rejectedReason, { reason: product.rejectionReason })}</Alert>
          )}
          <div className="flex gap-2">
            {["DRAFT", "REJECTED", "UNPUBLISHED"].includes(product.status) && (
              <ActionButton endpoint={`/api/v1/studio/products/${product.id}/submit`} label={requireReview ? S.submitReview : S.submit} variant="default" size="md" />
            )}
            {["PUBLISHED", "PENDING_REVIEW"].includes(product.status) && (
              <ActionButton endpoint={`/api/v1/studio/products/${product.id}/unpublish`} label={S.unpublish} variant="outline" size="md" />
            )}
          </div>
        </Section>
      </div>

      <div id="test" className="scroll-mt-20">
        <Section title={S.tabs.test} description={t.product.playgroundOwner}>
          {product.activeVersionId ? <Playground endpoint={`/api/v1/studio/products/${product.id}/test`} mode="owner" hint={t.product.realOutput} /> : <Empty>{S.checkVersion}</Empty>}
        </Section>
      </div>
    </div>
  );
}

/** Les paramètres de version sont envoyés dans `config` : le formulaire générique les regroupe. */
function VersionConfigFields({ t }: { t: Parameters<typeof PlanFields>[0]["t"] }) {
  const S = t.studio;
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="sm:col-span-3">
        <Field label={S.systemPrompt} htmlFor="cfg-system">
          <Textarea id="cfg-system" name="config.systemPrompt" rows={5} maxLength={20000} data-type="omit-empty" />
        </Field>
      </div>
      <Field label={S.model} htmlFor="cfg-model">
        <Input id="cfg-model" name="config.model" maxLength={120} data-type="omit-empty" />
      </Field>
      <Field label={S.maxTokens} htmlFor="cfg-max">
        <Input id="cfg-max" name="config.maxTokens" type="number" min={1} max={64000} data-type="int" />
      </Field>
      <Field label={S.temperature} htmlFor="cfg-temp">
        <Input id="cfg-temp" name="config.temperature" type="number" min={0} max={2} step={0.1} data-type="number" />
      </Field>
    </div>
  );
}
