import { db } from "@/server/db";
import { requireCreatorPage } from "@/server/studio/current";
import { getDictionary } from "@/i18n/server";
import { format } from "@/i18n";
import { DEFAULT_ANTHROPIC_MODEL } from "@/server/ai/connectors";
import { ApiForm } from "@/components/forms/api-form";
import { Badge, Field, Input } from "@/components/ui/primitives";
import { Empty, PageHeader, Section, Select } from "@/components/ui/kit";

export default async function ConnectorsPage() {
  const { creator } = await requireCreatorPage("/studio/connectors");
  const [{ t }, connectors, providers] = await Promise.all([
    getDictionary(),
    db.connector.findMany({ where: { creatorId: creator.id }, orderBy: { createdAt: "desc" }, include: { provider: { select: { name: true } }, _count: { select: { versions: true } } } }),
    db.provider.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
  ]);
  const S = t.studio;
  return (
    <div>
      <PageHeader title={S.nav.connectors} subtitle={S.webhookHelp} />
      <Section title={S.nav.connectors}>
        {connectors.length === 0 ? (
          <Empty>{S.noConnector}</Empty>
        ) : (
          <ul className="flex flex-col divide-y">
            {connectors.map((c) => (
              <li key={c.id} className="flex flex-col gap-3 py-4 md:flex-row md:items-start md:justify-between">
                <div className="min-w-0">
                  <p className="font-medium">{c.name}</p>
                  <p className="text-xs text-muted-foreground">{S.kinds[c.kind]}</p>
                  <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{c.provider?.name ?? c.baseUrl ?? "api.anthropic.com"} · {c.model ?? "—"}</p>
                  {c.secretHint && <Badge variant="outline" className="mt-2">{format(S.secretStored, { hint: c.secretHint })}</Badge>}
                </div>
                {c.kind !== "PLATFORM_PROVIDER" && (
                  <ApiForm endpoint={`/api/v1/studio/connectors/${c.id}`} method="PATCH" submitLabel={S.rotate} successText={S.saved} resetOnSuccess className="flex items-end gap-2">
                    <Input name="secret" type="password" placeholder={S.secret} required autoComplete="off" className="w-56" aria-label={S.secret} />
                  </ApiForm>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={S.newConnector} description={S.secretHint}>
        <ApiForm endpoint="/api/v1/studio/connectors" submitLabel={S.create} resetOnSuccess>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={S.name} htmlFor="c-name">
              <Input id="c-name" name="name" required maxLength={60} />
            </Field>
            <Field label={S.kind} htmlFor="c-kind">
              <Select id="c-kind" name="kind" defaultValue="OPENAI_COMPATIBLE">
                {(["OPENAI_COMPATIBLE", "ANTHROPIC", "HTTP_WEBHOOK", "PLATFORM_PROVIDER"] as const).map((k) => <option key={k} value={k}>{S.kinds[k]}</option>)}
              </Select>
            </Field>
            <Field label={S.baseUrl} htmlFor="c-url" hint="https://api.openai.com/v1 · http://localhost:11434/v1 (Ollama) · https://mon-serveur.fr/ia">
              <Input id="c-url" name="baseUrl" type="url" data-type="nullable" />
            </Field>
            <Field label={S.model} htmlFor="c-model" hint={`Anthropic : ${DEFAULT_ANTHROPIC_MODEL}`}>
              <Input id="c-model" name="model" data-type="nullable" maxLength={120} />
            </Field>
            <Field label={S.secret} htmlFor="c-secret" hint={S.secretHint}>
              <Input id="c-secret" name="secret" type="password" autoComplete="off" data-type="omit-empty" maxLength={500} />
            </Field>
            <Field label={S.provider} htmlFor="c-provider">
              <Select id="c-provider" name="providerId" data-type="nullable" defaultValue="">
                <option value="">{providers.length ? S.none : S.noProviders}</option>
                {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
            <Field label={S.timeout} htmlFor="c-timeout">
              <Input id="c-timeout" name="timeoutMs" type="number" min={1000} max={120000} defaultValue={60000} data-type="int" />
            </Field>
          </div>
        </ApiForm>
      </Section>
    </div>
  );
}
