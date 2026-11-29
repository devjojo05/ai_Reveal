import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { isProduction } from "@/server/env";
import { intlLocale } from "@/i18n";
import { getDictionary } from "@/i18n/server";
import { Badge, Card, CardContent } from "@/components/ui/primitives";

export const metadata = { title: "Dev mailbox", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Boîte de réception de développement : n'existe jamais en production. */
export default async function DevMailboxPage() {
  if (isProduction()) notFound();
  const [{ t, locale }, messages] = await Promise.all([
    getDictionary(),
    db.emailMessage.findMany({ orderBy: { createdAt: "desc" }, take: 30 }),
  ]);
  const dateFmt = new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "short", timeStyle: "medium" });

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t.devMailbox.title}</h1>
        <Badge variant="warning">{t.common.configRequired}</Badge>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">{t.devMailbox.description}</p>
      <div className="mt-8 flex flex-col gap-4">
        {messages.length === 0 && <p className="text-sm text-muted-foreground">{t.devMailbox.empty}</p>}
        {messages.map((m) => (
          <Card key={m.id}>
            <CardContent>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>→ {m.to}</span>
                <span className="tabular-nums">{dateFmt.format(m.createdAt)} · {m.status}</span>
              </div>
              <p className="mt-2 font-medium">{m.subject}</p>
              {m.body && <Linkified text={m.body} />}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/\S+)/g);
  return (
    <p className="mt-3 whitespace-pre-wrap break-words text-sm text-muted-foreground">
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} className="text-primary underline underline-offset-4">{p}</a>
        ) : (
          p
        ),
      )}
    </p>
  );
}
