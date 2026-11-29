import { TerminalSquare, TriangleAlert } from "lucide-react";
import { getCurrentSession, requireUser } from "@/server/auth/current";
import { findPendingRequest, normalizeUserCode } from "@/server/developers/device";
import { getDictionary } from "@/i18n/server";
import { Container } from "@/components/ui/kit";
import { Alert, Field, Input } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { CliDecision } from "./decision";

export const metadata = { title: "CLI" };
export const dynamic = "force-dynamic";

/**
 * /cli/authorize?code=XXXX-XXXX — l'utilisateur, connecté par son wallet,
 * autorise (ou refuse) le terminal qui a lancé « aimarket login ».
 */
export default async function CliAuthorizePage({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const { code: rawCode } = await searchParams;
  const code = typeof rawCode === "string" ? normalizeUserCode(rawCode).slice(0, 9) : "";
  const here = code ? `/cli/authorize?code=${encodeURIComponent(code)}` : "/cli/authorize";
  await requireUser(here);
  // Autoriser un appareil crée une clé d'accès : signature récente du wallet exigée.
  const elevated = (await getCurrentSession())?.session.elevated ?? false;
  const { t, locale } = await getDictionary();
  const C = t.cli;
  const request = code ? await findPendingRequest(code) : null;
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" });

  return (
    <Container size="md" className="py-14">
      <div className="mx-auto max-w-lg border border-foreground bg-card p-8 shadow-offset fade-in">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex size-10 items-center justify-center bg-foreground text-background">
            <TerminalSquare className="size-5" aria-hidden />
          </span>
          <h1 className="text-xl font-semibold tracking-tight">{C.title}</h1>
        </div>

        {!request ? (
          <>
            {code && <Alert tone="warning" className="mb-5">{C.invalid}</Alert>}
            <form method="get" className="flex flex-col gap-4">
              <Field label={C.enterCode} htmlFor="cli-code">
                <Input id="cli-code" name="code" required autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="ABCD-EFGH" maxLength={12} className="font-mono text-lg tracking-[0.3em] uppercase" />
              </Field>
              <div><Button type="submit">{C.continue}</Button></div>
            </form>
          </>
        ) : (
          <div className="flex flex-col gap-6">
            <p className="text-sm leading-relaxed text-muted-foreground">{C.intro}</p>
            <div className="border border-foreground py-5 text-center">
              <p className="text-xs uppercase tracking-widest text-muted-foreground">{C.code}</p>
              <p className="mt-1 font-mono text-3xl font-semibold tracking-[0.25em]" data-testid="cli-code">{request.userCode}</p>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
              <dt className="text-muted-foreground">{C.device}</dt>
              <dd className="font-mono text-xs leading-5 break-all">{request.clientName}</dd>
              <dt className="text-muted-foreground">{C.expires}</dt>
              <dd className="tabular-nums">{time.format(request.expiresAt)}</dd>
              <dt className="text-muted-foreground">{C.requestedFrom}</dt>
              <dd className="font-mono text-xs leading-5">{request.requestIp ?? "—"}</dd>
            </dl>
            <p className="text-sm leading-relaxed">{C.grants}</p>
            <p className="flex gap-2 border border-dashed border-foreground p-3 text-sm leading-relaxed">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {C.warning}
            </p>
            {elevated ? (
              <CliDecision userCode={request.userCode} />
            ) : (
              <div className="flex flex-col gap-3">
                <p className="text-sm">{C.reauth}</p>
                <a href={`/login?reauth=1&next=${encodeURIComponent(here)}`} className="inline-flex h-10 w-fit items-center border border-foreground bg-foreground px-4 text-sm font-medium text-background">{t.auth2.reauthLink}</a>
              </div>
            )}
            <p className="text-xs text-muted-foreground">{C.revokeHint} <a href="/dashboard/security" className="underline underline-offset-4">/dashboard/security</a></p>
          </div>
        )}
      </div>
    </Container>
  );
}
