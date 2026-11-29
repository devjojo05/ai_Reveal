import Link from "next/link";
import { requireCreatorPage } from "@/server/studio/current";
import { getDictionary } from "@/i18n/server";
import { format } from "@/i18n";
import { ActionButton, ApiForm } from "@/components/forms/api-form";
import { Alert, Field, Input } from "@/components/ui/primitives";
import { PageHeader, Section, Textarea } from "@/components/ui/kit";

export default async function StoreSettingsPage() {
  const { creator: c } = await requireCreatorPage("/studio/store");
  const { t } = await getDictionary();
  const S = t.studio;
  return (
    <div>
      <PageHeader title={S.storeTitle} actions={<Link href={`/@${c.handle}`} className="text-sm text-primary hover:underline">/@{c.handle} →</Link>} />
      <Section title={S.storeTitle}>
        <ApiForm endpoint="/api/v1/studio/creator" method="PATCH" submitLabel={S.save} successText={S.saved}>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label={S.storeName} htmlFor="displayName"><Input id="displayName" name="displayName" required maxLength={60} defaultValue={c.displayName} /></Field>
            <Field label={S.avatarUrl} htmlFor="avatarUrl"><Input id="avatarUrl" name="avatarUrl" type="url" data-type="nullable" defaultValue={c.avatarUrl ?? ""} /></Field>
            <Field label={S.bannerUrl} htmlFor="bannerUrl"><Input id="bannerUrl" name="bannerUrl" type="url" data-type="nullable" defaultValue={c.bannerUrl ?? ""} /></Field>
            <Field label={S.website} htmlFor="website"><Input id="website" name="website" type="url" data-type="nullable" defaultValue={c.website ?? ""} /></Field>
            <Field label={S.payoutWallet} htmlFor="payoutWallet" hint={S.walletHint}><Input id="payoutWallet" name="payoutWallet" data-type="nullable" defaultValue={c.payoutWallet ?? ""} className="font-mono text-xs" /></Field>
            <div className="md:col-span-2">
              <Field label={S.bio} htmlFor="bio"><Textarea id="bio" name="bio" data-type="nullable" rows={4} maxLength={2000} defaultValue={c.bio ?? ""} /></Field>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="affiliateEnabled" defaultChecked={c.affiliateEnabled} className="size-4 accent-[var(--primary)]" /> {S.affiliate}
            </label>
            <Field label={S.affiliateBps} htmlFor="affiliateBps">
              <Input id="affiliateBps" name="affiliateBps" type="number" min={0} max={3000} step={50} data-type="int" defaultValue={c.affiliateBps} />
            </Field>
          </div>
          <p className="text-xs text-muted-foreground">{S.affiliateBps} : 100 = 1 %.</p>
        </ApiForm>
      </Section>

      <Section title={S.domain}>
        {c.customDomain ? (
          <div className="flex flex-col gap-4">
            <p className="font-mono text-sm">{c.customDomain}</p>
            {c.customDomainVerifiedAt ? (
              <Alert tone="success">{S.domainVerified}</Alert>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">{format(S.domainHint, { domain: c.customDomain })}</p>
                <code className="w-fit rounded bg-muted px-3 py-2 font-mono text-xs">aimarket-verification={c.customDomainToken}</code>
                <ActionButton endpoint="/api/v1/studio/domain" body={{ verify: true }} label={S.verify} variant="default" />
              </>
            )}
            <ActionButton endpoint="/api/v1/studio/domain" body={{ domain: null }} label={S.removeDomain} variant="ghost" />
          </div>
        ) : (
          <ApiForm endpoint="/api/v1/studio/domain" submitLabel={S.save} className="flex flex-wrap items-end gap-2">
            <Input name="domain" placeholder="boutique.mondomaine.com" required className="w-72" aria-label={S.domain} />
          </ApiForm>
        )}
      </Section>
    </div>
  );
}
