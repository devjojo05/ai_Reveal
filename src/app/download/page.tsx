import { readFile } from "node:fs/promises";
import path from "node:path";
import { Download, Terminal } from "lucide-react";
import { getCurrentUser } from "@/server/auth/current";
import { env } from "@/server/env";
import { format } from "@/i18n";
import { getDictionary } from "@/i18n/server";
import { Alert } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button";
import { Container } from "@/components/ui/kit";

export const metadata = { title: "Télécharger" };
export const dynamic = "force-dynamic";

interface InstallerInfo {
  version: string;
  file: string;
  size: number;
  sha256: string;
}

/** Description de l'installateur, écrite par `npm run desktop:dist` (absente tant qu'il n'est pas construit). */
async function installer(): Promise<InstallerInfo | null> {
  try {
    const raw = await readFile(path.join(/*turbopackIgnore: true*/ process.cwd(), "public", "download", "aimarket-desktop.json"), "utf8");
    const info = JSON.parse(raw) as InstallerInfo;
    return /^[\w .()-]+\.exe$/.test(info.file) && /^[0-9a-f]{64}$/.test(info.sha256) ? info : null;
  } catch {
    return null;
  }
}

const size = (n: number) => `${Math.round(n / 2 ** 20)} Mo`;

export default async function DownloadPage() {
  const [{ t }, info, user] = await Promise.all([getDictionary(), installer(), getCurrentUser()]);
  const S = t.site;
  const base = env().APP_URL;

  return (
    <Container size="md" className="py-16">
      <h1 className="text-3xl font-semibold tracking-tight">{S.dlTitle}</h1>
      <p className="mt-2 text-muted-foreground">{S.dlSubtitle}</p>

      <div className="mt-10 border border-foreground p-8 shadow-offset">
        {info ? (
          <>
            <ButtonLink href={`/download/${encodeURIComponent(info.file)}`} size="lg">
              <Download /> {S.dlButton}
            </ButtonLink>
            <p className="mt-3 text-sm text-muted-foreground">{format(S.dlVersion, { version: info.version, size: size(info.size) })}</p>
            <p className="mt-4 text-xs font-medium">{S.dlChecksum}</p>
            <code className="mt-1 block break-all font-mono text-xs">{info.sha256}</code>
            <p className="mt-4 border border-dashed border-foreground p-3 text-xs leading-relaxed">{S.dlUnsigned}</p>
          </>
        ) : (
          <Alert tone="warning">{S.dlMissing}</Alert>
        )}
      </div>

      <section className="mt-12">
        <h2 className="font-semibold">{S.reqTitle}</h2>
        <ul className="mt-3 list-inside list-disc text-sm leading-relaxed text-muted-foreground">
          {S.req.map((r) => <li key={r}>{r}</li>)}
        </ul>
      </section>

      <section id="developpeurs" className="mt-12 scroll-mt-20 border-t pt-12">
        <h2 className="flex items-center gap-2 font-semibold"><Terminal className="size-4" aria-hidden /> {S.devToolsTitle}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{S.devToolsText}</p>
        <pre className="mt-4 overflow-x-auto rounded-md bg-muted p-4 font-mono text-xs">{`# Windows (PowerShell)
Invoke-WebRequest ${base}/cli/aimarket.mjs -OutFile aimarket.mjs
# macOS / Linux
curl -fsSLo aimarket.mjs ${base}/cli/aimarket.mjs

node aimarket.mjs login --url ${base}
node aimarket.mjs init --local      # modèle .gguf exécuté chez les acheteurs
node aimarket.mjs deploy --submit   # chiffrement, envoi, contrôles, validation`}</pre>
        <div className="mt-4 flex flex-wrap gap-3">
          <ButtonLink href="/cli/aimarket.mjs" variant="outline" size="sm">{S.devToolsCli}</ButtonLink>
          {user && <ButtonLink href="/developers" variant="ghost" size="sm">{S.devToolsAccount}</ButtonLink>}
        </div>
      </section>
    </Container>
  );
}
