import { ArrowRight, BadgeCheck, Box, Cpu, Download, ShieldCheck, Wallet, WifiOff } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import { getSetting } from "@/server/settings";
import { format, intlLocale } from "@/i18n";
import { getDictionary } from "@/i18n/server";
import { formatBps } from "@/lib/money";

const pillarIcons = [ShieldCheck, BadgeCheck, Cpu, Box, Wallet, WifiOff];

/** Vitrine : l'application se télécharge, les IA s'exécutent sur le PC de l'utilisateur. */
export default async function HomePage() {
  const [{ t, locale }, commissionBps] = await Promise.all([getDictionary(), getSetting("commission.standard_bps")]);
  const S = t.site;
  const rate = formatBps(commissionBps, intlLocale(locale));

  return (
    <>
      <section className="relative overflow-hidden border-b">
        <div className="grid-lines pointer-events-none absolute inset-0" aria-hidden />
        <div className="relative mx-auto flex max-w-5xl flex-col items-center px-4 pb-24 pt-24 text-center sm:pt-32">
          <Badge variant="outline" className="fade-in bg-card">{S.badge}</Badge>
          <h1 className="fade-in mt-6 text-balance text-5xl font-semibold tracking-tight sm:text-7xl">{S.title}</h1>
          <p className="fade-in mt-6 max-w-2xl text-pretty text-base leading-relaxed text-muted-foreground sm:text-lg">{S.subtitle}</p>
          <div className="fade-in mt-10 flex flex-col gap-3 sm:flex-row">
            <ButtonLink href="/download" size="lg">
              <Download /> {S.download}
            </ButtonLink>
            <ButtonLink href="/download#developpeurs" size="lg" variant="outline" className="bg-card">
              {S.publish} <ArrowRight />
            </ButtonLink>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{S.stepsTitle}</h2>
        <ol className="mt-10 grid gap-4 md:grid-cols-3">
          {S.steps.map((s, i) => (
            <li key={s.title} className="rounded-lg border bg-card p-6">
              <span className="grid size-9 place-items-center rounded-md bg-foreground font-mono text-sm font-semibold text-background">{i + 1}</span>
              <h3 className="mt-4 font-medium">{s.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="border-y bg-muted">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{S.pillarsTitle}</h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {S.pillars.map((p, i) => {
              const Icon = pillarIcons[i] ?? Box;
              return (
                <div key={p.title} className="rounded-lg border bg-card p-6">
                  <span className="grid size-9 place-items-center rounded-md border">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <h3 className="mt-4 font-medium">{p.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{p.text}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl gap-10 px-4 py-20 sm:px-6 lg:grid-cols-2">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{S.devTitle}</h2>
          <p className="mt-4 leading-relaxed text-muted-foreground">{format(S.devText, { rate })}</p>
          <ButtonLink href="/download#developpeurs" variant="outline" className="mt-6">
            {S.devCta} <ArrowRight />
          </ButtonLink>
        </div>
        <pre className="overflow-x-auto rounded-lg border bg-card p-6 font-mono text-xs leading-relaxed">{`aimarket init --local
aimarket deploy --submit

→ modèle chiffré sur votre PC
→ envoi avec reprise
→ contrôles automatiques
→ validation par l'équipe, signature
✓ disponible dans l'app des acheteurs`}</pre>
      </section>

      <section className="border-t">
        <div className="mx-auto max-w-3xl px-4 py-16 text-center sm:px-6">
          <h2 className="text-lg font-semibold">{S.honestTitle}</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{S.honestText}</p>
        </div>
      </section>
    </>
  );
}
