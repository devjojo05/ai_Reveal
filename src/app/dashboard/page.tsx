import Link from "next/link";
import { requirePermission } from "@/server/auth/current";
import { db } from "@/server/db";
import { isProduction } from "@/server/env";
import { isEntitlementActive } from "@/server/billing/entitlements";
import { format, intlLocale } from "@/i18n";
import { getDictionary } from "@/i18n/server";
import { hasPermission } from "@/lib/rbac";
import { dateFmt } from "@/lib/format";
import { ResendVerificationButton } from "@/components/auth/forms";
import { ProductLogo } from "@/components/market/product-card";
import { ButtonLink } from "@/components/ui/button";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { Empty, Section } from "@/components/ui/kit";

export const metadata = { title: "Tableau de bord" };

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ mail?: string }> }) {
  const user = await requirePermission("dashboard.access", "/dashboard");
  const [{ t, locale }, { mail }, record, entitlements] = await Promise.all([
    getDictionary(),
    searchParams,
    db.user.findUniqueOrThrow({ where: { id: user.id }, select: { createdAt: true } }),
    db.entitlement.findMany({
      where: { userId: user.id, revokedAt: null },
      include: { product: { select: { slug: true, name: true, logoUrl: true } }, plan: { select: { name: true, kind: true } } },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const D = t.dashboard;
  const active = entitlements.filter((e) => isEntitlementActive(e));
  const isCreator = hasPermission(user.roles, "studio.access");

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{format(D.welcome, { name: user.displayName })}</h1>
        <ButtonLink href="/studio" variant={isCreator ? "secondary" : "default"} size="sm">{isCreator ? t.dash.openStudio : t.dash.becomeCreator}</ButtonLink>
      </div>

      {user.email && !user.emailVerified && (
        <Alert tone="info" className="mt-6">
          <div className="flex flex-col gap-3">
            <p>{t.wallet.emailPending} : {user.email}</p>
            {mail === "0" && !isProduction() && (
              <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
                <span>{t.auth.emailNotDelivered}</span>
                <ButtonLink href="/dev/mailbox" size="sm" variant="secondary">{t.auth.devMailbox}</ButtonLink>
              </div>
            )}
            <ResendVerificationButton />
          </div>
        </Alert>
      )}

      <Section title={t.dash.activeAccess}>
        {active.length === 0 ? (
          <Empty>
            <Link href="/marketplace" className="text-primary underline-offset-4 hover:underline">{t.nav2.marketplace} →</Link>
          </Empty>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {active.map((e) => (
              <li key={e.id}>
                <Link href={`/p/${e.product.slug}#try`} className="flex items-center gap-3 rounded-md border p-3 hover:bg-muted/40">
                  <ProductLogo name={e.product.name} url={e.product.logoUrl} size={36} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{e.product.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {e.plan.name}
                      {e.quotaLimit != null && ` · ${format(t.dash.quotaUsed, { used: e.quotaUsed, limit: e.quotaLimit })}`}
                      {e.credits > 0n && ` · ${t.dash.credits} : ${e.credits.toString()}`}
                    </p>
                  </div>
                  {e.endsAt && <span className="text-xs text-muted-foreground">{dateFmt(e.endsAt, locale, "short")}</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>{D.profile}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 text-sm">
            <dt className="text-muted-foreground">{t.auth.displayName}</dt>
            <dd>{user.displayName}</dd>
            <dt className="text-muted-foreground">Wallet</dt>
            <dd className="break-all font-mono text-xs">{user.wallet ?? "—"}</dd>
            <dt className="text-muted-foreground">{t.wallet.email}</dt>
            <dd className="flex flex-wrap items-center gap-2">
              {user.email ? (
                <>
                  <span className="break-all">{user.email}</span>
                  <Badge variant={user.emailVerified ? "success" : "warning"}>{user.emailVerified ? D.verified : D.notVerified}</Badge>
                </>
              ) : (
                <Link href="/dashboard/security" className="text-primary hover:underline">{t.wallet.email} →</Link>
              )}
            </dd>
            <dt className="text-muted-foreground">{D.roles}</dt>
            <dd className="flex flex-wrap gap-1.5">
              {user.roles.map((r) => (
                <Badge key={r} variant="outline" className="font-mono">{r}</Badge>
              ))}
            </dd>
            <dt className="text-muted-foreground">{D.memberSince}</dt>
            <dd>{record.createdAt.toLocaleDateString(intlLocale(locale), { dateStyle: "long" })}</dd>
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
