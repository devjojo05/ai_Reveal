import { db } from "@/server/db";
import { env } from "@/server/env";
import { requireUser } from "@/server/auth/current";
import { WEBHOOK_EVENTS } from "@/server/developers/events";
import { hasPermission } from "@/lib/rbac";
import { getDictionary } from "@/i18n/server";
import { dateTimeFmt } from "@/lib/format";
import { Download } from "lucide-react";
import { ActionButton, ApiForm } from "@/components/forms/api-form";
import { Alert, Badge, Field, Input } from "@/components/ui/primitives";
import { Container, Empty, PageHeader, Section, Table } from "@/components/ui/kit";

export const metadata = { title: "Développeurs" };

export default async function DevelopersPage() {
  const user = await requireUser("/developers");
  const { t, locale } = await getDictionary();
  const D = t.dev;
  const base = env().APP_URL;
  const allowed = hasPermission(user.roles, "developer.access");

  const [keys, hooks, usage, apiProducts] = allowed
    ? await Promise.all([
        db.apiKey.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" } }),
        db.webhookEndpoint.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, include: { deliveries: { orderBy: { createdAt: "desc" }, take: 1 } } }),
        db.usageEvent.findMany({ where: { userId: user.id, apiKeyId: { not: null } }, orderBy: { createdAt: "desc" }, take: 50, include: { product: { select: { name: true } } } }),
        db.product.findMany({ where: { status: "PUBLISHED", apiEnabled: true, entitlements: { some: { userId: user.id, revokedAt: null } } }, select: { slug: true, name: true }, take: 5 }),
      ])
    : [[], [], [], []];
  const slug = apiProducts[0]?.slug ?? "mon-ia";

  return (
    <Container size="lg">
      <PageHeader title={D.title} subtitle={D.intro} />
      {!allowed ? (
        <Alert tone="info" className="mt-6">
          {D.needRole} <a href="/studio" className="text-primary underline">{t.dash.becomeCreator} →</a>
        </Alert>
      ) : (
        <>
          <Section title={D.keys}>
            {keys.length === 0 ? (
              <Empty>{D.noKeys}</Empty>
            ) : (
              <Table head={[D.keyName, "Préfixe", D.scopes, D.rateLimit, D.lastUsed, ""]}>
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td>{k.name}</td>
                    <td className="font-mono text-xs">{k.prefix}…</td>
                    <td><span className="flex flex-wrap gap-1">{k.scopes.map((sc) => <Badge key={sc} variant="outline" className="font-mono">{sc}</Badge>)}</span></td>
                    <td className="tabular-nums">{k.rateLimitPerMin}/min</td>
                    <td className="text-muted-foreground">{k.lastUsedAt ? dateTimeFmt(k.lastUsedAt, locale) : D.never}</td>
                    <td>{k.revokedAt ? <Badge variant="outline">{D.revoked}</Badge> : <ActionButton endpoint={`/api/v1/developers/keys/${k.id}`} method="DELETE" label={D.revoke} variant="ghost" confirmText={`${D.revoke} « ${k.name} » ?`} />}</td>
                  </tr>
                ))}
              </Table>
            )}
            <div className="mt-6 border-t pt-6">
              <p className="mb-3 text-xs text-warning">{D.keyOnce}</p>
              <ApiForm endpoint="/api/v1/developers/keys" submitLabel={D.newKey} onSuccessShow="key" resetOnSuccess className="flex flex-wrap items-end gap-3">
                <Field label={D.keyName} htmlFor="k-name"><Input id="k-name" name="name" required maxLength={60} className="w-56" /></Field>
                <Field label={D.rateLimit} htmlFor="k-rate"><Input id="k-rate" name="rateLimitPerMin" type="number" min={1} max={600} defaultValue={60} data-type="int" className="w-32" /></Field>
                <fieldset className="flex flex-wrap items-center gap-4 pb-2 text-sm">
                  <legend className="sr-only">{D.scopes}</legend>
                  <label className="flex items-center gap-1.5"><input type="checkbox" name="scope-run" value="run" data-group="scopes" defaultChecked className="size-4" />{D.scopeRun}</label>
                  <label className="flex items-center gap-1.5"><input type="checkbox" name="scope-studio" value="studio" data-group="scopes" className="size-4" />{D.scopeStudio}</label>
                </fieldset>
              </ApiForm>
              <p className="mt-3 text-xs text-muted-foreground">{D.scopesHint}</p>
            </div>
          </Section>

          <Section title={D.cliTitle} description={D.cliIntro} actions={<a href="/cli/aimarket.mjs" download className="inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap border border-foreground px-3 text-sm font-medium hover:bg-muted"><Download className="size-4" aria-hidden />{D.cliDownload}</a>}>
            <div className="flex flex-col gap-3 text-sm leading-relaxed text-muted-foreground">
              <p>{D.cliInstall}</p>
              <pre className="overflow-x-auto rounded-md bg-muted p-4 font-mono text-xs text-foreground">{`# macOS / Linux
curl -fsSLo aimarket.mjs ${base}/cli/aimarket.mjs

# Windows (PowerShell)
Invoke-WebRequest ${base}/cli/aimarket.mjs -OutFile aimarket.mjs

node aimarket.mjs login --url ${base}`}</pre>
              <p>{D.cliLogin}</p>
              <pre className="overflow-x-auto rounded-md bg-muted p-4 font-mono text-xs text-foreground">{`node aimarket.mjs init            # aimarket.json, prompt.md, README.md
node aimarket.mjs validate        # vérifications locales, rien n'est envoyé
node aimarket.mjs deploy --submit # boutique, connecteur, fiche, version, offres, images
node aimarket.mjs test "Bonjour"  # essai, sans consommer de quota
node aimarket.mjs logs            # dernières exécutions
node aimarket.mjs stats           # ventes et revenus`}</pre>
              <p>{D.cliSecrets}</p>
              <p className="text-xs">{D.cliDocs}</p>
            </div>
          </Section>

          <Section title={D.docs}>
            <div className="flex flex-col gap-3 text-sm leading-relaxed text-muted-foreground">
              <p>{D.docsAuth}</p>
              <pre className="overflow-x-auto rounded-md bg-muted p-4 font-mono text-xs text-foreground">{`curl -X POST ${base}/api/v1/products/${slug}/run \\
  -H "Authorization: Bearer aim_…" \\
  -H "Content-Type: application/json" \\
  -d '{"messages":[{"role":"user","content":"Résume ce texte : …"}]}'

# Réponse
{ "data": { "id": "…", "output": { "type": "text", "text": "…" },
            "usage": { "units": 1, "inputTokens": 42, "outputTokens": 128 } } }`}</pre>
              <pre className="overflow-x-auto rounded-md bg-muted p-4 font-mono text-xs text-foreground">{`// JavaScript / TypeScript
const res = await fetch("${base}/api/v1/products/${slug}/run", {
  method: "POST",
  headers: { Authorization: \`Bearer \${process.env.AIM_API_KEY}\`, "Content-Type": "application/json" },
  body: JSON.stringify({ messages: [{ role: "user", content: "Bonjour" }] }),
});
const { data, error } = await res.json();`}</pre>
              <p>{D.docsErrors}</p>
              <p>{D.docsWebhooks}</p>
              <p>GET {base}/api/v1/products?q=…&amp;type=…&amp;sort=popular — catalogue public.</p>
            </div>
          </Section>

          <Section title={D.webhooks}>
            {hooks.length === 0 ? (
              <Empty>{D.noWebhooks}</Empty>
            ) : (
              <ul className="mb-6 flex flex-col divide-y text-sm">
                {hooks.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <p className="break-all font-mono text-xs">{h.url}</p>
                      <p className="text-xs text-muted-foreground">{h.events.join(", ")}{h.deliveries[0] ? ` · ${h.deliveries[0].status} ${h.deliveries[0].responseStatus ?? ""}` : ""}</p>
                    </div>
                    <ActionButton endpoint={`/api/v1/developers/webhooks/${h.id}`} method="DELETE" label={t.dash.remove} variant="ghost" />
                  </li>
                ))}
              </ul>
            )}
            <p className="mb-3 text-xs text-warning">{D.secretOnce}</p>
            <ApiForm endpoint="/api/v1/developers/webhooks" submitLabel={t.studio.create} onSuccessShow="secret" resetOnSuccess>
              <Field label={D.url} htmlFor="w-url"><Input id="w-url" name="url" type="url" required className="max-w-md" /></Field>
              <fieldset className="flex flex-wrap gap-3 text-sm">
                <legend className="mb-2 text-sm font-medium">{D.events}</legend>
                {WEBHOOK_EVENTS.map((e) => (
                  <label key={e} className="flex items-center gap-1.5">
                    <input type="checkbox" name={`ev-${e}`} value={e} data-group="events" className="size-4 accent-[var(--primary)]" />
                    <span className="font-mono text-xs">{e}</span>
                  </label>
                ))}
              </fieldset>
            </ApiForm>
          </Section>

          <Section title={D.requests}>
            {usage.length === 0 ? (
              <Empty>{t.dash.noUsage}</Empty>
            ) : (
              <Table head={[t.dash.date, t.dash.product, t.dash.status, t.dash.units, t.dash.latency]}>
                {usage.map((u) => (
                  <tr key={u.id}>
                    <td className="text-muted-foreground">{dateTimeFmt(u.createdAt, locale)}</td>
                    <td>{u.product.name}</td>
                    <td><Badge variant={u.status === "OK" ? "success" : "warning"}>{u.status}</Badge> {u.errorCode && <span className="font-mono text-xs text-muted-foreground">{u.errorCode}</span>}</td>
                    <td className="tabular-nums">{u.units}</td>
                    <td className="tabular-nums text-muted-foreground">{u.latencyMs} ms</td>
                  </tr>
                ))}
              </Table>
            )}
          </Section>
        </>
      )}
    </Container>
  );
}
