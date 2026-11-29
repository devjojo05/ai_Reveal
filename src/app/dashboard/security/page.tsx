import { requireUser, readSessionCookie } from "@/server/auth/current";
import { db } from "@/server/db";
import { DELETE_CONFIRMATION, listSessions } from "@/server/account/account";
import { hashToken } from "@/server/crypto/tokens";
import { getDictionary } from "@/i18n/server";
import { format } from "@/i18n";
import { dateTimeFmt } from "@/lib/format";
import { ActionButton, ApiForm } from "@/components/forms/api-form";
import { ButtonLink } from "@/components/ui/button";
import { Badge, Field, Input } from "@/components/ui/primitives";
import { Empty, Section } from "@/components/ui/kit";

export const metadata = { title: "Compte et sécurité" };

/**
 * Compte et sécurité : tout ce qui donne accès au compte (wallets, sessions, appareils de l'app,
 * clés de la CLI et des intégrations) est visible et révocable ici, par tout utilisateur.
 */
export default async function SecurityPage() {
  const user = await requireUser("/dashboard/security");
  const [{ t, locale }, record, sessions, token, keys, devices] = await Promise.all([
    getDictionary(),
    db.user.findUniqueOrThrow({ where: { id: user.id }, select: { email: true, emailVerifiedAt: true, wallets: { orderBy: { createdAt: "asc" } }, creator: { select: { payoutWallet: true } } } }),
    listSessions(user.id),
    readSessionCookie(),
    db.apiKey.findMany({ where: { userId: user.id, revokedAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, name: true, prefix: true, scopes: true, lastUsedAt: true, createdAt: true } }),
    db.device.findMany({ where: { userId: user.id, revokedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, createdAt: true, lastSeenAt: true } }),
  ]);
  const D = t.dash;
  const W = t.wallet;
  const S = t.secu;
  const current = token ? hashToken(token) : null;
  const word = DELETE_CONFIRMATION[locale];

  return (
    <div>
      <Section title={W.identity} description={W.identityHint}>
        <ul className="flex flex-col divide-y text-sm">
          {record.wallets.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="break-all font-mono">{w.address}</span>
              <span className="flex items-center gap-2">
                {record.creator?.payoutWallet === w.address && <Badge variant="outline">{S.payout}</Badge>}
                {record.wallets.length > 1 && record.creator?.payoutWallet !== w.address && (
                  <ActionButton endpoint={`/api/v1/me/wallets/${w.id}`} method="DELETE" label={S.removeWallet} variant="ghost" confirmText={S.removeWalletConfirm} />
                )}
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title={W.email} description={W.emailHint} actions={record.email ? <Badge variant={record.emailVerifiedAt ? "success" : "warning"}>{record.emailVerifiedAt ? W.emailVerified : W.emailPending}</Badge> : undefined}>
        <div className="flex flex-col gap-3">
          <ApiForm endpoint="/api/v1/me/email" submitLabel={t.common.save} successText={W.emailSent} className="flex flex-wrap items-end gap-2">
            <Input name="email" type="email" autoComplete="email" required defaultValue={record.email ?? ""} className="w-72" aria-label={W.email} />
          </ApiForm>
          {record.email && <div><ActionButton endpoint="/api/v1/me/email" method="DELETE" label={W.removeEmail} variant="ghost" /></div>}
        </div>
      </Section>

      <Section title={S.devices} description={S.devicesHint}>
        {devices.length === 0 ? (
          <Empty>{S.noDevices}</Empty>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {devices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <p>{d.name}</p>
                  <p className="text-xs text-muted-foreground">{format(D.lastSeen, { date: dateTimeFmt(d.lastSeenAt, locale) })}</p>
                </div>
                <ActionButton endpoint={`/api/v1/devices/${d.id}`} method="DELETE" label={D.revoke} variant="ghost" confirmText={S.revokeDeviceConfirm} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={S.keys} description={S.keysHint}>
        {keys.length === 0 ? (
          <Empty>{S.noKeys}</Empty>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {keys.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p>{k.name} <span className="font-mono text-xs text-muted-foreground">{k.prefix}…</span></p>
                  <p className="text-xs text-muted-foreground">{k.scopes.join(", ")} · {k.lastUsedAt ? format(D.lastSeen, { date: dateTimeFmt(k.lastUsedAt, locale) }) : S.neverUsed}</p>
                </div>
                <ActionButton endpoint={`/api/v1/me/api-keys/${k.id}`} method="DELETE" label={D.revoke} variant="ghost" />
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={D.sessions}>
        <ul className="flex flex-col divide-y text-sm">
          {sessions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <p className="truncate">{s.userAgent ?? "—"}</p>
                <p className="text-xs text-muted-foreground">{format(D.lastSeen, { date: dateTimeFmt(s.lastSeenAt, locale) })}</p>
              </div>
              {s.tokenHash === current ? <Badge variant="primary">{D.thisDevice}</Badge> : <ActionButton endpoint={`/api/v1/me/sessions/${s.id}`} method="DELETE" label={D.revoke} variant="ghost" />}
            </li>
          ))}
        </ul>
      </Section>

      <Section title={D.export} description={D.exportHint}>
        <ButtonLink href="/api/v1/me/export" variant="outline" prefetch={false}>{D.download}</ButtonLink>
      </Section>

      <Section title={D.deleteAccount} description={D.deleteHint}>
        <ApiForm endpoint="/api/v1/me/delete" submitLabel={D.deleteAccount} redirectTo="/" className="flex max-w-sm flex-col gap-4">
          <Field label={format(W.deleteHint, { word })} htmlFor="del-confirm">
            <Input id="del-confirm" name="confirmation" required autoComplete="off" placeholder={word} />
          </Field>
        </ApiForm>
      </Section>
    </div>
  );
}
