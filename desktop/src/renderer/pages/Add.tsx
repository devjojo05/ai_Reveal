import { useEffect, useState } from "react";
import { FileUp, FolderUp, Link2, Play, Upload, X } from "lucide-react";
import type { Nav } from "../App";
import type { AppInfo, HfFile, HfListing, PersonalModelInfo, Source, Unsupported } from "../../shared/ipc";
import { bytes, call, ERRORS, errorText, on } from "../lib";
import { Alert, Badge, Button, Card, Input, PageTitle, Progress } from "../ui";
import { useToast } from "../toast";
import { t } from "../i18n";

const quant = (name: string) => /(?:^|[-_.])((?:I?Q\d(?:_[A-Z0-9]+)*)|F16|F32|BF16)(?=[-_.]|\.gguf$)/i.exec(name)?.[1]?.toUpperCase() ?? null;
const fileName = (p: string) => p.split(/[\\/]/).pop()!;

export function budgetBytes(info: AppInfo) {
  const vram = info.gpu && info.gpu.backend !== "cpu" ? info.gpu.vramGb : null;
  return (vram ? vram * 0.85 : info.ramGb * 0.5) * 2 ** 30;
}

export function pickFor<T extends { size: number }>(items: T[], info: AppInfo): T | undefined {
  const fit = items.filter((i) => i.size <= budgetBytes(info)).sort((a, b) => b.size - a.size);
  return fit[0] ?? [...items].sort((a, b) => a.size - b.size)[0];
}

export function explain(reason: Unsupported, name: string): { text: string; search?: string } {
  switch (reason) {
    case "safetensors":
    case "pytorch":
      return {
        text: t(
          "Ce sont les fichiers d'origine du modèle (format Transformers). L'app ne les lit pas tels quels : il lui faut la version GGUF, que la communauté publie pour la plupart des modèles connus.",
          "These are the model's original files (Transformers format). The app can't read them as they are: it needs the GGUF version, which the community publishes for most well-known models.",
        ),
        search: name,
      };
    case "onnx":
      return { text: t("Un fichier ONNX seul ne suffit pas : il faut le code JavaScript qui l'utilise. Mettez-les ensemble dans un dossier avec un index.js, puis ajoutez le dossier.", "An ONNX file alone isn't enough: it needs the JavaScript code that uses it. Put them together in a folder with an index.js, then add the folder.") };
    case "split":
      return { text: t("Ce modèle est découpé en plusieurs morceaux. Prenez plutôt une version en un seul fichier (Q4_K_M par exemple).", "This model is split into several parts. Pick a single-file version instead (Q4_K_M for example)."), search: name };
    case "mmproj":
      return { text: t("C'est un fichier complémentaire pour la vision (mmproj), pas un modèle à lui seul.", "This is a vision add-on file (mmproj), not a model on its own.") };
    case "not_gguf":
      return { text: t("Le fichier porte l'extension .gguf mais son contenu n'en est pas un. Il est peut-être incomplet : téléchargez-le à nouveau.", "The file has the .gguf extension but isn't one. It may be incomplete: download it again.") };
    case "empty":
      return { text: t("Ce dossier est vide.", "This folder is empty.") };
    case "archive_invalid":
      return { text: t("Archive .zip illisible, ou qui essaie d'écrire en dehors de son dossier : refusée.", "Unreadable .zip archive, or one that tries to write outside its folder: refused.") };
    case "archive_too_large":
      return { text: t("Archive trop grande (plus de 64 Go une fois décompressée).", "Archive too large (over 64 GB once unpacked).") };
    default:
      return { text: t("Format non reconnu. Ce qui marche : un fichier .gguf, un dossier qui en contient, une archive .zip, un projet aimarket.json ou un dossier de code avec index.js.", "Format not recognised. What works: a .gguf file, a folder containing some, a .zip archive, an aimarket.json project or a code folder with index.js.") };
  }
}

export function SourceSummary({ source }: { source: Source }) {
  if (source.kind === "gguf") {
    const one = source.files.length === 1 ? source.files[0]! : null;
    return (
      <div className="text-sm">
        <p className="font-semibold">
          {one ? one.meta?.name || fileName(one.path) : t(`${source.files.length} tailles du même modèle`, `${source.files.length} sizes of the same model`)}
          {source.fromArchive && <span className="ml-2 font-normal text-muted-foreground">{t("(extrait de l'archive)", "(unpacked from the archive)")}</span>}
        </p>
        <ul className="mt-1 flex flex-col gap-0.5 text-xs text-muted-foreground">
          {source.files.map((f) => (
            <li key={f.path} className="truncate" title={f.path}>
              {fileName(f.path)} · {bytes(f.size)}
              {[f.meta?.quantization, f.meta?.contextLength ? `${t("contexte", "context")} ${f.meta.contextLength}` : null, f.meta?.license ? `${t("licence", "licence")} ${f.meta.license}` : null].filter(Boolean).map((x) => ` · ${x}`).join("")}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (source.kind === "project") return <p className="text-sm"><span className="font-semibold">{t("Projet prêt à publier", "Project ready to publish")}</span> <span className="text-muted-foreground">(aimarket.json)</span><span className="block truncate font-mono text-xs text-muted-foreground">{source.folder}</span></p>;
  if (source.kind === "web") {
    return (
      <p className="text-sm">
        <span className="font-semibold">{t("Code JavaScript / WebAssembly", "JavaScript / WebAssembly code")}</span>{" "}
        <span className="text-muted-foreground">· {t("démarre par", "starts with")} {source.entry} · {source.files} {t("fichier(s)", "file(s)")} · {bytes(source.size)}{source.assets.length ? ` · ${source.assets.join(", ")}` : ""}</span>
        <span className="block truncate font-mono text-xs text-muted-foreground">{source.folder}</span>
      </p>
    );
  }
  return null;
}

export function Add({ nav, paths }: { nav: Nav; paths?: string[] }) {
  const toast = useToast();
  const [source, setSource] = useState<Source | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [hf, setHf] = useState<HfListing | null>(null);
  const [hfBusy, setHfBusy] = useState(false);
  const [downloads, setDownloads] = useState<Record<string, { id: string; done: number; total: number; state: string; error?: string; name: string }>>({});

  const detect = async (p: Promise<Source | null>) => {
    setError(null);
    setBusy(true);
    try {
      const s = await p;
      if (s) setSource(s);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (paths?.length) void detect(call<Source>("add:detect", { paths }));
  }, [paths]);

  useEffect(
    () =>
      on<{ id: string; done: number; total: number; state: string; error?: string; name: string }>("personal:progress", (p) => {
        setDownloads((d) => ({ ...d, [p.id]: p }));
        if (p.state === "done") toast(t(`« ${p.name} » est prêt : il est dans « Mes modèles ».`, `"${p.name}" is ready: it's in "My models".`), "success");
        if (p.state === "error") toast(`${p.name} : ${ERRORS[p.error ?? ""] ?? p.error}`, "warning");
      }),
    [toast],
  );

  const useHere = async (files: string[]) => {
    try {
      const added = await call<PersonalModelInfo[]>("personal:addDropped", { paths: files });
      const m = added[0];
      if (m) nav.go({ name: "personal", id: m.id, title: m.name });
    } catch (e) {
      setError(errorText(e));
    }
  };

  const listHf = async () => {
    setError(null);
    setHf(null);
    setHfBusy(true);
    try {
      const l = await call<HfListing>("add:hfList", { url: url.trim() });
      setHf(l);
      if (!l.files.some((f) => f.kind === "model")) setError(t("Aucun fichier GGUF dans ce dépôt. Cherchez le même modèle avec « GGUF » dans le nom.", "No GGUF file in this repository. Look for the same model with \"GGUF\" in its name."));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setHfBusy(false);
    }
  };

  const downloadHf = async (f: HfFile) => {
    if (!hf) return;
    try {
      await call("add:hfDownload", { repo: hf.repo, revision: hf.revision, file: f.path, sha256: f.sha256 });
    } catch (e) {
      setError(errorText(e));
    }
  };

  const found = hf?.files.filter((f) => f.kind === "model") ?? [];
  const suggested = pickFor(found, nav.info);
  const models = suggested ? [suggested, ...found.filter((f) => f !== suggested)] : found;
  const active = Object.values(downloads).filter((d) => d.state === "downloading");
  const help = source?.kind === "unsupported" ? explain(source.reason, source.name) : null;

  return (
    <div className="fade-in flex flex-col gap-6">
      <PageTitle title={t("Ajouter un modèle", "Add a model")} subtitle={t("Un fichier, un dossier ou un lien. L'app regarde ce que c'est et vous propose la suite.", "A file, a folder or a link. The app works out what it is and suggests what to do next.")} />

      <div className="flex flex-col items-center gap-4 border-2 border-dashed border-foreground px-6 py-10 text-center">
        <p className="text-lg font-semibold">{t("Glissez un fichier ou un dossier ici", "Drop a file or a folder here")}</p>
        <div className="flex gap-2">
          <Button disabled={busy} onClick={() => void detect(call<Source | null>("add:pick", { folder: false }))}><FileUp className="size-4" aria-hidden /> {t("Choisir un fichier", "Choose a file")}</Button>
          <Button variant="outline" disabled={busy} onClick={() => void detect(call<Source | null>("add:pick", { folder: true }))}><FolderUp className="size-4" aria-hidden /> {t("Choisir un dossier", "Choose a folder")}</Button>
        </div>
        <p className="max-w-xl text-xs text-muted-foreground">
          {t(".gguf · plusieurs .gguf (tailles différentes) · dossier · archive .zip · projet aimarket.json · code JavaScript ou WebAssembly", ".gguf · several .gguf (different sizes) · folder · .zip archive · aimarket.json project · JavaScript or WebAssembly code")}
        </p>
        {busy && <p className="text-xs">{t("Lecture…", "Reading…")}</p>}
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      {source && source.kind !== "unsupported" && (
        <Card className="p-5">
          <div className="flex items-start justify-between gap-4">
            <SourceSummary source={source} />
            <button title={t("Fermer", "Close")} className="opacity-60 hover:opacity-100" onClick={() => setSource(null)}><X className="size-4" aria-hidden /></button>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line-soft pt-4">
            {source.kind === "gguf" && (
              <Button onClick={() => void useHere([pickFor(source.files, nav.info)!.path])}>
                <Play className="size-4" aria-hidden /> {source.files.length > 1 ? t(`Utiliser ici (${fileName(pickFor(source.files, nav.info)!.path)})`, `Use here (${fileName(pickFor(source.files, nav.info)!.path)})`) : t("Utiliser sur ce PC", "Use on this PC")}
              </Button>
            )}
            <Button variant={source.kind === "gguf" ? "outline" : "primary"} onClick={() => nav.go({ name: "publish", source })}>
              <Upload className="size-4" aria-hidden /> {source.kind === "project" ? t("Publier ce projet", "Publish this project") : t("Publier", "Publish")}
            </Button>
            {source.kind === "gguf" && <span className="text-xs text-muted-foreground">{t("« Utiliser » le garde pour vous, rien n'est envoyé.", "\"Use\" keeps it for you, nothing is sent.")}</span>}
            {source.kind === "web" && <span className="text-xs text-muted-foreground">{t("Le code tourne dans un espace isolé, sans accès à Internet.", "The code runs in an isolated space, with no Internet access.")}</span>}
          </div>
        </Card>
      )}

      {help && source?.kind === "unsupported" && (
        <Alert tone="warning">
          <span className="font-medium">{source.name}</span> : {help.text}
          {help.search && (
            <>
              {" "}
              <button className="underline underline-offset-2" onClick={() => void call("app:open", { url: `https://huggingface.co/models?search=${encodeURIComponent(`${help.search!.split("/").pop()} gguf`)}` })}>
                {t("Chercher la version GGUF", "Find the GGUF version")}
              </button>
            </>
          )}
        </Alert>
      )}

      <Card className="p-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Link2 className="size-4" aria-hidden /> {t("Depuis Hugging Face", "From Hugging Face")}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{t("Collez l'adresse de la page du modèle. L'app liste les fichiers et indique celui qui convient à ce PC.", "Paste the model page address. The app lists the files and points out the one that suits this PC.")}</p>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void listHf();
          }}
        >
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF" className="flex-1 font-mono text-xs" />
          <Button type="submit" variant="outline" disabled={!url.trim() || hfBusy}>{hfBusy ? t("Lecture…", "Reading…") : t("Voir les fichiers", "Show files")}</Button>
        </form>
        {hf && models.length > 0 && (
          <ul className="mt-4 flex flex-col divide-y divide-line-soft border-t border-line-soft">
            {models.map((f) => (
              <li key={f.path} className="flex items-center gap-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate font-mono text-xs" title={f.path}>{fileName(f.path)}</span>
                {quant(fileName(f.path)) && <span className="w-20 text-xs text-muted-foreground">{quant(fileName(f.path))}</span>}
                <span className="w-20 text-right text-xs tabular-nums">{bytes(f.size)}</span>
                <span className="w-28">{f === suggested && <Badge tone="solid">{t("pour ce PC", "for this PC")}</Badge>}</span>
                <Button size="sm" variant={f === suggested ? "primary" : "outline"} onClick={() => void downloadHf(f)}>{t("Télécharger", "Download")}</Button>
              </li>
            ))}
          </ul>
        )}
        {hf && models.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{t("Plus le fichier est gros, plus les réponses sont fines, et plus il faut de mémoire. L'empreinte SHA-256 est vérifiée quand Hugging Face la fournit.", "The bigger the file, the better the answers, and the more memory it needs. The SHA-256 is checked when Hugging Face provides it.")}</p>}
        {active.map((d) => (
          <div key={d.id} className="mt-3 flex items-center gap-3">
            <div className="flex-1"><Progress value={d.total ? d.done / d.total : 0.02} label={`${d.name} · ${bytes(d.done)}${d.total ? ` / ${bytes(d.total)}` : ""}`} /></div>
            <Button size="sm" variant="ghost" onClick={() => call("personal:cancel", { id: d.id })}><X className="size-3.5" aria-hidden /> {t("Annuler", "Cancel")}</Button>
          </div>
        ))}
      </Card>

      <p className="text-sm text-muted-foreground">
        {t("Vous voulez vendre ou partager votre modèle ?", "Want to sell or share your model?")}{" "}
        <button className="underline underline-offset-2" onClick={() => nav.go({ name: "creator" })}>{t("Comment devenir créateur", "How to become a creator")}</button>
      </p>
    </div>
  );
}
