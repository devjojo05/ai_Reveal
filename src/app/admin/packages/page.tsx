import { CheckCircle2, CircleDashed, CircleSlash, TriangleAlert, XCircle } from "lucide-react";
import { requirePermission } from "@/server/auth/current";
import { db } from "@/server/db";
import { listPackagesForReview } from "@/server/packages/review";
import { platformSigningKey } from "@/server/packages/common";
import { getAllSettings } from "@/server/settings";
import { AI_REVIEW_MODELS } from "@/server/review/models";
import { hasPermission } from "@/lib/rbac";
import { getDictionary } from "@/i18n/server";
import { dateTimeFmt } from "@/lib/format";
import { ActionButton } from "@/components/forms/api-form";
import { Alert, Badge } from "@/components/ui/primitives";
import { Empty, PageHeader, Section } from "@/components/ui/kit";
import { VerificationBadge } from "@/components/verification-badge";
import { ReviewSettingsForm } from "./review-settings";

export const dynamic = "force-dynamic";

const human = (n: bigint) => (n >= 1n << 30n ? `${(Number(n) / 2 ** 30).toFixed(2)} Go` : n >= 1n << 20n ? `${(Number(n) / 2 ** 20).toFixed(1)} Mo` : `${n} o`);

interface Check {
  name: string;
  status: "ok" | "failed" | "warning" | "skipped";
  detail: string;
  hold?: boolean;
}

const ICON = { ok: CheckCircle2, failed: XCircle, warning: TriangleAlert, skipped: CircleSlash } as const;

function CheckList({ checks }: { checks: Check[] }) {
  return (
    <ul className="flex flex-col gap-1.5 text-xs">
      {checks.map((c, i) => {
        const Icon = ICON[c.status] ?? CircleSlash;
        return (
          <li key={i} className={`flex gap-2 ${c.status === "failed" || c.hold ? "font-semibold" : ""}`}>
            <Icon className="mt-px size-4 shrink-0" aria-label={c.status} />
            <span><span className="font-mono">{c.name}</span> — {c.detail}</span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Vérification des IA : la plateforme contrôle automatiquement chaque version (modèle réellement chargé
 * et testé, code exécuté sans réseau, contenu et licence relus) et publie celles qui passent tout (badge
 * orange). Ici : les versions mises en attente (contrôle impossible sur ce serveur), les décisions
 * automatiques récentes, et la vérification manuelle facultative (badge vert).
 */
export default async function AdminPackagesPage() {
  const user = await requirePermission("admin.access", "/admin/packages");
  const { t, locale } = await getDictionary();
  const P = t.adminx.pkg;
  const [queue, decided, settings] = await Promise.all([
    listPackagesForReview(),
    db.modelPackage.findMany({
      where: { status: { in: ["APPROVED", "CHECK_FAILED", "REJECTED"] } },
      orderBy: { updatedAt: "desc" },
      take: 40,
      include: {
        version: { select: { id: true, version: true, manualVerifiedAt: true, status: true } },
        product: { select: { name: true, slug: true, activeVersionId: true, creator: { select: { displayName: true } } } },
      },
    }),
    getAllSettings(),
  ]);
  const signing = Boolean(platformSigningKey());
  const canWrite = hasPermission(user.roles, "admin.settings.write");
  const held = queue.filter((p) => p.status === "IN_REVIEW");
  const checking = queue.filter((p) => p.status === "CHECKING");
  const badgeLabels = { auto: t.site.verifiedAuto, manual: t.site.verifiedManual };

  return (
    <div>
      <PageHeader title={P.title} subtitle={P.intro} />
      {!signing && <Alert tone="danger" className="mb-4">{P.signingMissing}</Alert>}

      <Section title={P.settings.title}>
        <ReviewSettingsForm
          initial={{ "review.auto": settings["review.auto"], "review.max_load_gb": settings["review.max_load_gb"], "review.ai_policy": settings["review.ai_policy"], "review.ai_model": settings["review.ai_model"] }}
          canWrite={canWrite}
          models={AI_REVIEW_MODELS}
          aiConfigured={Boolean(process.env.ANTHROPIC_API_KEY)}
        />
      </Section>

      <Section title={`${P.queue} (${held.length})`}>
        {held.length === 0 ? (
          <Empty>{P.empty}</Empty>
        ) : (
          <ul className="flex flex-col gap-6">
            {held.map((p) => {
              const checks = (p.checks ?? []) as unknown as Check[];
              return (
                <li key={p.id} className="border-2 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold">{p.product.name} <span className="font-normal text-muted-foreground">v{p.version.version}</span></p>
                      <p className="text-xs text-muted-foreground">
                        {p.product.creator.displayName} (@{p.product.creator.handle}) · {p.runtime === "LLAMA_CPP" ? "llama.cpp (GGUF)" : P.webRuntime} · {dateTimeFmt(p.createdAt, locale)}
                      </p>
                    </div>
                    <Badge variant="warning">{P.status.IN_REVIEW}</Badge>
                  </div>
                  {p.reviewNote && <p className="mt-3 text-sm">{p.reviewNote}</p>}
                  <div className="mt-4 grid gap-4 text-sm lg:grid-cols-2">
                    <div>
                      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{P.files}</p>
                      <ul className="flex flex-col gap-1 font-mono text-xs">
                        {p.files.map((f) => (
                          <li key={f.path}>
                            {f.path} · {f.role} · {human(f.size)} · {f.hosting === "PLATFORM" ? P.hostedPlatform : <span className="break-all">{f.url}</span>}
                          </li>
                        ))}
                      </ul>
                      {p.version.changelog && <p className="mt-3 text-xs text-muted-foreground">{p.version.changelog}</p>}
                    </div>
                    <div>
                      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{P.checks}</p>
                      <CheckList checks={checks} />
                    </div>
                  </div>
                  <div className="mt-5 flex flex-wrap gap-2 border-t border-line-soft pt-4">
                    <ActionButton endpoint={`/api/v1/admin/packages/${p.id}`} body={{ action: "approve" }} label={P.approve} variant="default" confirmText={P.approveConfirm} />
                    <ActionButton endpoint={`/api/v1/admin/packages/${p.id}`} body={{ action: "reject" }} label={P.reject} variant="outline" prompt={{ key: "note", label: P.rejectReason }} />
                    <ActionButton endpoint={`/api/v1/admin/packages/${p.id}`} body={{ action: "recheck" }} label={P.recheck} variant="ghost" />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      {checking.length > 0 && (
        <Section title={`${P.status.CHECKING} (${checking.length})`}>
          <ul className="flex flex-col divide-y text-sm">
            {checking.map((p) => (
              <li key={p.id} className="flex items-center gap-2 py-2">
                <CircleDashed className="size-4" aria-hidden /> {p.product.name} <span className="text-muted-foreground">v{p.version.version} · {dateTimeFmt(p.createdAt, locale)}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={P.decided}>
        {decided.length === 0 ? (
          <Empty>{P.noneDecided}</Empty>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {decided.map((p) => {
              const auto = p.status === "APPROVED" ? !p.reviewedById : p.status === "CHECK_FAILED";
              const active = p.product.activeVersionId === p.version.id;
              return (
                <li key={p.id} className="flex flex-col gap-2 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{p.product.name}</span>
                      <span className="text-muted-foreground">v{p.version.version} · {p.product.creator.displayName}{p.reviewedAt ? ` · ${dateTimeFmt(p.reviewedAt, locale)}` : ""}</span>
                      <Badge variant={p.status === "APPROVED" ? "outline" : "danger"}>{p.status === "APPROVED" && !active ? P.status.ARCHIVED : P.status[p.status as keyof typeof P.status]}</Badge>
                      <span className="text-xs text-muted-foreground">{auto ? P.byAutomatic : P.byAdmin}</span>
                      {p.status === "APPROVED" && active && <VerificationBadge level={p.version.manualVerifiedAt ? "manual" : "auto"} labels={badgeLabels} />}
                      {active && <span className="text-xs">· {P.active}</span>}
                    </span>
                    <span className="flex flex-wrap gap-2">
                      {p.status === "APPROVED" && !p.version.manualVerifiedAt && (
                        <ActionButton endpoint={`/api/v1/admin/versions/${p.version.id}`} body={{ verified: true }} label={P.verify} variant="outline" confirmText={P.verifyConfirm} />
                      )}
                      {p.status === "APPROVED" && p.version.manualVerifiedAt && (
                        <ActionButton endpoint={`/api/v1/admin/versions/${p.version.id}`} body={{ verified: false }} label={P.unverify} variant="ghost" />
                      )}
                      {p.status === "APPROVED" && <ActionButton endpoint={`/api/v1/admin/packages/${p.id}`} body={{ action: "revoke" }} label={P.revoke} variant="ghost" prompt={{ key: "note", label: P.revokeReason }} />}
                      {p.status === "CHECK_FAILED" && <ActionButton endpoint={`/api/v1/admin/packages/${p.id}`} body={{ action: "recheck" }} label={P.recheck} variant="ghost" />}
                    </span>
                  </div>
                  {p.status !== "APPROVED" && p.reviewNote && <p className="text-xs text-muted-foreground">{p.reviewNote}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </div>
  );
}
