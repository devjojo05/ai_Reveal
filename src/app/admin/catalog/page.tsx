import { db } from "@/server/db";
import { providerKeyConfigured } from "@/server/admin/admin";
import { getDictionary } from "@/i18n/server";
import { format } from "@/i18n";
import { ApiForm } from "@/components/forms/api-form";
import { Badge, Field, Input } from "@/components/ui/primitives";
import { Empty, Section, Select, Table } from "@/components/ui/kit";

export default async function AdminCatalog() {
  const [{ t }, categories, providers] = await Promise.all([
    getDictionary(),
    db.category.findMany({ orderBy: [{ sortOrder: "asc" }, { slug: "asc" }], include: { _count: { select: { products: true } } } }),
    db.provider.findMany({ orderBy: { name: "asc" } }),
  ]);
  const A = t.adminx;
  return (
    <div>
      <Section title={A.categories}>
        {categories.length === 0 ? <Empty>{A.none}</Empty> : (
          <Table head={["Slug", "FR", "EN", "Ordre", t.studio.nav.products]}>
            {categories.map((c) => (
              <tr key={c.id}>
                <td className="font-mono text-xs">{c.slug}</td>
                <td>{c.nameFr}</td>
                <td>{c.nameEn}</td>
                <td className="tabular-nums">{c.sortOrder}</td>
                <td className="tabular-nums">{c._count.products}</td>
              </tr>
            ))}
          </Table>
        )}
        <div className="mt-6 border-t pt-6">
          <ApiForm endpoint="/api/v1/admin/categories" submitLabel={t.studio.create} resetOnSuccess className="flex flex-wrap items-end gap-3">
            <Field label="Slug" htmlFor="cat-slug"><Input id="cat-slug" name="slug" required pattern="[a-z0-9-]{2,40}" className="w-40" /></Field>
            <Field label="FR" htmlFor="cat-fr"><Input id="cat-fr" name="nameFr" required className="w-48" /></Field>
            <Field label="EN" htmlFor="cat-en"><Input id="cat-en" name="nameEn" required className="w-48" /></Field>
            <Field label="Ordre" htmlFor="cat-order"><Input id="cat-order" name="sortOrder" type="number" min={0} defaultValue={0} data-type="int" className="w-24" /></Field>
          </ApiForm>
        </div>
      </Section>

      <Section title={A.providers}>
        {providers.length === 0 ? <Empty>{A.none}</Empty> : (
          <Table head={["Nom", "Type", A.defaultModel, A.inputPrice, A.outputPrice, "Clé"]} minWidth={860}>
            {providers.map((p) => (
              <tr key={p.id}>
                <td>{p.name} {!p.active && <Badge variant="outline">off</Badge>}</td>
                <td className="text-xs">{p.kind}</td>
                <td className="font-mono text-xs">{p.defaultModel}</td>
                <td className="tabular-nums">{(Number(p.inputMicrosPerMTok) / 1e6).toFixed(2)} $</td>
                <td className="tabular-nums">{(Number(p.outputMicrosPerMTok) / 1e6).toFixed(2)} $</td>
                <td>{providerKeyConfigured(p.apiKeyEnv) ? <Badge variant="success">{A.keyConfigured}</Badge> : <Badge variant="warning">{format(A.keyMissing, { env: p.apiKeyEnv })}</Badge>}</td>
              </tr>
            ))}
          </Table>
        )}
        <div className="mt-6 border-t pt-6">
          <ApiForm endpoint="/api/v1/admin/providers" submitLabel={t.studio.create} resetOnSuccess>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Slug" htmlFor="pv-slug"><Input id="pv-slug" name="slug" required pattern="[a-z0-9-]{2,40}" /></Field>
              <Field label="Nom" htmlFor="pv-name"><Input id="pv-name" name="name" required /></Field>
              <Field label="Type" htmlFor="pv-kind">
                <Select id="pv-kind" name="kind"><option value="OPENAI_COMPATIBLE">OpenAI-compatible</option><option value="ANTHROPIC">Anthropic</option></Select>
              </Field>
              <Field label={t.studio.baseUrl} htmlFor="pv-url"><Input id="pv-url" name="baseUrl" type="url" required /></Field>
              <Field label={A.envVar} htmlFor="pv-env"><Input id="pv-env" name="apiKeyEnv" required pattern="[A-Z][A-Z0-9_]{2,60}" placeholder="OPENAI_API_KEY" /></Field>
              <Field label={A.defaultModel} htmlFor="pv-model"><Input id="pv-model" name="defaultModel" required /></Field>
              <Field label={A.inputPrice} htmlFor="pv-in"><Input id="pv-in" name="inputUsdPerMTok" type="number" step="0.01" min={0} required data-type="number" /></Field>
              <Field label={A.outputPrice} htmlFor="pv-out"><Input id="pv-out" name="outputUsdPerMTok" type="number" step="0.01" min={0} required data-type="number" /></Field>
            </div>
          </ApiForm>
        </div>
      </Section>
    </div>
  );
}
