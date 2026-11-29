import Link from "next/link";
import { getDictionary } from "@/i18n/server";
import { search } from "@/server/admin/insights";
import { dateFmt, money } from "@/lib/format";
import { Badge } from "@/components/ui/primitives";
import { Empty, Section } from "@/components/ui/kit";

export default async function AdminSearch({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const [{ locale }, { q = "" }] = await Promise.all([getDictionary(), searchParams]);
  const L = (fr: string, en: string) => (locale === "en" ? en : fr);
  const r = await search(q);
  const none = !r.users.length && !r.products.length && !r.orders.length;
  return (
    <Section title={L(`Résultats pour « ${q} »`, `Results for "${q}"`)}>
      {q.trim().length < 2 ? (
        <Empty>{L("Tapez au moins 2 caractères : nom, wallet, e-mail, boutique, produit ou numéro de commande.", "Type at least 2 characters: name, wallet, e-mail, store, product or order number.")}</Empty>
      ) : none ? (
        <Empty>{L("Rien trouvé.", "Nothing found.")}</Empty>
      ) : (
        <div className="flex flex-col gap-6 text-sm">
          {r.users.length > 0 && (
            <div>
              <h3 className="mb-2 font-semibold">{L("Comptes", "Accounts")}</h3>
              <ul className="flex flex-col divide-y border-y">
                {r.users.map((u) => (
                  <li key={u.id} className="flex flex-wrap items-center gap-3 py-2">
                    <Link href={`/admin/users/${u.id}`} className="font-medium hover:underline">{u.displayName}</Link>
                    {u.creator && <span className="text-muted-foreground">@{u.creator.handle}</span>}
                    <span className="font-mono text-xs text-muted-foreground">{u.wallets[0]?.address ?? u.email ?? ""}</span>
                    {u.status !== "ACTIVE" && <Badge variant="danger">{u.status}</Badge>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {r.products.length > 0 && (
            <div>
              <h3 className="mb-2 font-semibold">{L("Produits", "Products")}</h3>
              <ul className="flex flex-col divide-y border-y">
                {r.products.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-3 py-2">
                    <Link href={`/admin/products/${p.id}`} className="font-medium hover:underline">{p.name}</Link>
                    <span className="text-muted-foreground">@{p.creator.handle}</span>
                    <Badge variant={p.status === "PUBLISHED" ? "success" : "outline"}>{p.status}</Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {r.orders.length > 0 && (
            <div>
              <h3 className="mb-2 font-semibold">{L("Commandes", "Orders")}</h3>
              <ul className="flex flex-col divide-y border-y">
                {r.orders.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center gap-3 py-2">
                    <span className="font-mono text-xs">{o.id}</span>
                    <span>{o.product.name}</span>
                    <span className="tabular-nums">{money(o.total, o.currency, locale)}</span>
                    <Badge variant="outline">{o.status}</Badge>
                    <span className="text-muted-foreground">{dateFmt(o.createdAt, locale, "short")}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}
