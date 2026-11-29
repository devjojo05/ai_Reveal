import { ButtonLink } from "@/components/ui/button";
import { getDictionary } from "@/i18n/server";

export default async function NotFound() {
  const { t } = await getDictionary();
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-4 py-32 text-center">
      <p className="font-mono text-sm text-muted-foreground">404</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">{t.errors.notFound}</h1>
      <ButtonLink href="/" variant="outline" className="mt-8">{t.nav.home}</ButtonLink>
    </div>
  );
}
