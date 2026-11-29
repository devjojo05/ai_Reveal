import Link from "next/link";
import { listUsers } from "@/server/admin/admin";
import { requirePermission } from "@/server/auth/current";
import { getDictionary } from "@/i18n/server";
import { hasPermission } from "@/lib/rbac";
import { dateFmt } from "@/lib/format";
import { ActionButton } from "@/components/forms/api-form";
import { Badge, Input } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Section, Table } from "@/components/ui/kit";

export default async function AdminUsers({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const me = await requirePermission("admin.users.manage", "/admin/users");
  const [{ t, locale }, { q, page }] = await Promise.all([getDictionary(), searchParams]);
  const { total, users } = await listUsers(q?.trim() || undefined, Math.max(1, Number(page) || 1));
  const A = t.adminx;
  const canGrant = hasPermission(me.roles, "admin.roles.grant");
  return (
    <Section title={`${A.users} (${total})`}>
      <form className="mb-4 flex gap-2" method="get">
        <Input name="q" defaultValue={q} placeholder={A.search} className="max-w-sm" aria-label={A.search} />
        <Button type="submit" variant="outline">{t.market.apply}</Button>
      </form>
      <Table head={["Wallet", t.auth.displayName, t.dashboard.roles, t.dash.status, t.dashboard.memberSince, ""]} minWidth={900}>
        {users.map((u) => (
          <tr key={u.id}>
            <td className="break-all"><span className="font-mono text-xs">{u.wallets[0]?.address ?? "—"}</span>{u.email && <span className="block text-xs text-muted-foreground">{u.email}</span>}{u.creator && <span className="ml-1 text-xs text-muted-foreground">@{u.creator.handle}</span>}</td>
            <td><Link href={`/admin/users/${u.id}`} className="font-medium hover:underline">{u.displayName}</Link></td>
            <td>
              <div className="flex flex-wrap gap-1">
                {u.roles.map((r) => <Badge key={r.role} variant="outline" className="font-mono">{r.role}</Badge>)}
              </div>
            </td>
            <td><Badge variant={u.status === "ACTIVE" ? "success" : "danger"}>{u.status}</Badge></td>
            <td className="text-muted-foreground">{dateFmt(u.createdAt, locale, "short")}</td>
            <td>
              <div className="flex flex-wrap gap-1">
                {u.id !== me.id && u.status === "ACTIVE" && (
                  <ActionButton endpoint={`/api/v1/admin/users/${u.id}`} method="PATCH" body={{ status: "SUSPENDED" }} prompt={{ key: "reason", label: A.reason }} label={A.suspend} variant="ghost" />
                )}
                {u.status === "SUSPENDED" && <ActionButton endpoint={`/api/v1/admin/users/${u.id}`} method="PATCH" body={{ status: "ACTIVE" }} label={A.reactivate} variant="ghost" />}
                {canGrant && !u.roles.some((r) => r.role === "ADMIN") && u.status === "ACTIVE" && (
                  <ActionButton endpoint={`/api/v1/admin/users/${u.id}`} method="PATCH" body={{ role: "ADMIN", grant: true }} label={`${A.grant} ADMIN`} variant="ghost" confirmText={`${A.grant} ADMIN ?`} />
                )}
                {canGrant && u.roles.some((r) => r.role === "ADMIN") && (
                  <ActionButton endpoint={`/api/v1/admin/users/${u.id}`} method="PATCH" body={{ role: "ADMIN", grant: false }} label={`${A.revokeRole} ADMIN`} variant="ghost" />
                )}
              </div>
            </td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}
