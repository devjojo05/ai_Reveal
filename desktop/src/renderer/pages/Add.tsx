import { useEffect, useState } from "react";
import { FileUp, FolderUp, Link2, Play, Upload, Wand2, X } from "lucide-react";
import type { Nav } from "../App";
import type { AppInfo, ConvertPlan, HfFile, HfListing, PersonalModelInfo, Source, Unsupported } from "../../shared/ipc";
import { bytes, call, ERRORS, errorText, on, plural } from "../lib";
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
        <span className="text-muted-foreground">· {t("démarre par", "starts with")} {source.entry} · {plural(source.files, ["fichier", "fichiers"], ["file", "files"])} · {bytes(source.size)}{source.assets.length ? ` · ${source.assets.join(", ")}` : ""}</span>
        <span className="block truncate font-mono text-xs text-muted-foreground">{source.folder}</span>
      </p>
    );
  }
  return null;
}

export function Add({ nav, paths, initial, onPublish }: { nav: Nav; paths?: string[]; initial?: Source; onPublish?: (s: Source) => void }) {
  const embedded = Boolean(onPublish);
  const publish = (s: Source) => (onPublish ? onPublish(s) : nav.go({ name: "publish", source: s }));
  const toast = useToast();
  const [source, setSource] = useState<Source | null>(initial ?? null);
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
      if (s && onPublish && (s.kind === "gguf" || s.kind === "project" || s.kind === "web")) onPublish(s);
      else if (s) setSource(s);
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

  const listHf = async (target = url) => {
    setError(null);
    setHf(null);
    setHfBusy(true);
    try {
      const l = await call<HfListing>("add:hfList", { url: target.trim() });
      setHf(l);
      if (!l.files.some((f) => f.kind === "model")) {
        if (l.plan) setSource({ kind: "convert", plan: l.plan });
        else setError(t("Rien d'utilisable dans ce dépôt.", "Nothing usable in this repository."));
      }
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
      {!embedded && <PageTitle title={t("Ajouter un modèle", "Add a model")} subtitle={t("Un fichier, un dossier ou un lien. L'app regarde ce que c'est et vous propose la suite.", "A file, a folder or a link. The app works out what it is and suggests what to do next.")} />}

      <div className="flex flex-col items-center gap-4 border-2 border-dashed border-foreground px-6 py-10 text-center">
        <p className="text-lg font-semibold">{t("Glissez un fichier ou un dossier ici", "Drop a file or a folder here")}</p>
        <div className="flex gap-2">
          <Button disabled={busy} onClick={() => void detect(call<Source | null>("add:pick", { folder: false }))}><FileUp className="size-4" aria-hidden /> {t("Choisir un fichier", "Choose a file")}</Button>
          <Button variant="outline" disabled={busy} onClick={() => void detect(call<Source | null>("add:pick", { folder: true }))}><FolderUp className="size-4" aria-hidden /> {t("Choisir un dossier", "Choose a folder")}</Button>
        </div>
        <p className="max-w-xl text-xs text-muted-foreground">
          {t("Un modèle, un dossier, une archive .zip (un projet GitHub par exemple) ou le code d'une IA. L'app s'occupe du reste.", "A model, a folder, a .zip archive (a GitHub project for example) or an AI's code. The app takes care of the rest.")}
        </p>
        {busy && <p className="text-xs">{t("Lecture…", "Reading…")}</p>}
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      {source?.kind === "convert" && (
        <ConvertCard
          key={source.plan.id}
          plan={source.plan}
          onReady={(s) => (onPublish ? onPublish(s) : setSource(s))}
          onAlternative={(repo) => {
            const u = `https://huggingface.co/${repo}`;
            setUrl(u);
            setSource(null);
            void listHf(u);
          }}
          onClose={() => setSource(null)}
        />
      )}

      {source && source.kind !== "unsupported" && source.kind !== "convert" && (
        <Card className="p-5">
          <div className="flex items-start justify-between gap-4">
            <SourceSummary source={source} />
            <button title={t("Fermer", "Close")} className="opacity-60 hover:opacity-100" onClick={() => setSource(null)}><X className="size-4" aria-hidden /></button>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line-soft pt-4">
            {source.kind === "gguf" && !embedded && (
              <Button onClick={() => void useHere([pickFor(source.files, nav.info)!.path])}>
                <Play className="size-4" aria-hidden /> {source.files.length > 1 ? t(`Utiliser ici (${fileName(pickFor(source.files, nav.info)!.path)})`, `Use here (${fileName(pickFor(source.files, nav.info)!.path)})`) : t("Utiliser sur ce PC", "Use on this PC")}
              </Button>
            )}
            <Button variant={source.kind === "gguf" ? "outline" : "primary"} onClick={() => publish(source)}>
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

      {!embedded && <p className="text-sm text-muted-foreground">
        {t("Vous voulez vendre ou partager votre modèle ?", "Want to sell or share your model?")}{" "}
        <button className="underline underline-offset-2" onClick={() => nav.go({ name: "creator" })}>{t("Comment devenir créateur", "How to become a creator")}</button>
      </p>}
    </div>
  );
}

function ConvertCard({ plan, onReady, onAlternative, onClose }: { plan: ConvertPlan; onReady(s: Source): void; onAlternative(repo: string): void; onClose(): void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [p, setP] = useState<{ stage: string; done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(
    () =>
      on<{ id: string; stage: string; done: number; total: number }>("prepare:progress", (x) => {
        if (x.id === plan.id) setP(x);
      }),
    [plan.id],
  );
  const size = plan.sizeBytes ? bytes(plan.sizeBytes) : null;
  const intro =
    plan.mode === "gguf"
      ? t(`Ce projet utilise ${plan.repo}. Une version prête pour l'app existe : elle sera téléchargée${size ? ` (${size} environ)` : ""}.`, `This project uses ${plan.repo}. A version ready for the app exists: it will be downloaded${size ? ` (about ${size})` : ""}.`)
      : plan.repo
        ? t(`Ce projet utilise le modèle ${plan.repo}${size ? ` (${size} à télécharger)` : ""}. L'app le télécharge et le prépare pour qu'il tourne ici.`, `This project uses the model ${plan.repo}${size ? ` (${size} to download)` : ""}. The app downloads it and prepares it to run here.`)
        : t(`Le modèle est dans le dossier${size ? ` (${size})` : ""}. L'app le prépare pour qu'il tourne ici.`, `The model is in the folder${size ? ` (${size})` : ""}. The app prepares it to run here.`);
  const problems: Record<NonNullable<ConvertPlan["problem"]>, string> = {
    arch: t(`Ce type de modèle${plan.arch ? ` (${plan.arch})` : ""} ne peut pas encore être préparé automatiquement.`, `This kind of model${plan.arch ? ` (${plan.arch})` : ""} can't be prepared automatically yet.`),
    tokenizer: t("Il manque le vocabulaire du modèle (tokenizer.model) : l'app ne peut pas le préparer.", "The model's vocabulary (tokenizer.model) is missing: the app can't prepare it."),
    weights: t("Les poids du modèle sont introuvables, ou dans un ancien format que l'app ne lit pas.", "The model weights can't be found, or are in an old format the app can't read."),
    not_found: t(`Le modèle ${plan.repo ?? ""} est introuvable sur Hugging Face.`, `The model ${plan.repo ?? ""} can't be found on Hugging Face.`),
    gated: t("Ce modèle demande un compte Hugging Face et l'acceptation de sa licence.", "This model requires a Hugging Face account and accepting its licence."),
    network: t("Hugging Face ne répond pas : vérifiez la connexion, puis ajoutez à nouveau le projet.", "Hugging Face isn't answering: check the connection, then add the project again."),
  };
  const g = plan.prefill.generation;
  const settings = [
    g.temperature != null && `${t("température", "temperature")} ${g.temperature}`,
    g.topK != null && `top_k ${g.topK}`,
    g.topP != null && `top_p ${g.topP}`,
    g.repeatPenalty != null && `${t("pénalité de répétition", "repetition penalty")} ${g.repeatPenalty}`,
    g.maxTokens != null && `${t("longueur", "length")} ${g.maxTokens}`,
  ]
    .filter(Boolean)
    .join(" · ");

  const run = async () => {
    setError(null);
    setBusy(true);
    try {
      const s = await call<Source>("add:prepare", { id: plan.id });
      toast(t(`« ${plan.name} » est prêt.`, `"${plan.name}" is ready.`), "success");
      onReady(s);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
      setP(null);
    }
  };

  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 text-sm">
          <p className="font-semibold">
            {plan.name}
            {plan.fromArchive && <span className="ml-2 font-normal text-muted-foreground">{t("(extrait de l'archive)", "(unpacked from the archive)")}</span>}
          </p>
          <p className="mt-1 text-muted-foreground">{plan.problem ? problems[plan.problem] : intro}</p>
          <ul className="mt-2 flex flex-col gap-0.5 text-xs text-muted-foreground">
            {plan.prefill.license && <li>{t("Licence", "Licence")} : {plan.prefill.license}</li>}
            {settings && <li>{t("Réglages repris du code", "Settings taken from the code")} : {settings}</li>}
            {plan.prefill.description && <li className="line-clamp-2">{plan.prefill.description}</li>}
          </ul>
        </div>
        {!busy && (
          <button title={t("Fermer", "Close")} className="opacity-60 hover:opacity-100" onClick={onClose}>
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>
      <div className="mt-4 border-t border-line-soft pt-4">
        {plan.problem ? (
          plan.alternatives.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>{t("Versions prêtes trouvées :", "Ready versions found:")}</span>
              {plan.alternatives.map((a) => (
                <Button key={a} size="sm" variant="outline" onClick={() => onAlternative(a)}>{a}</Button>
              ))}
            </div>
          )
        ) : busy ? (
          <div className="flex items-center gap-3">
            <div className="flex-1">
              <Progress
                value={p && p.total ? p.done / p.total : 0.02}
                label={!p ? t("Démarrage…", "Starting…") : p.stage === "download" ? `${t("Téléchargement", "Downloading")} ${bytes(p.done)} / ${bytes(p.total)}` : `${t("Préparation", "Preparing")} ${p.done} / ${p.total}`}
              />
            </div>
            <Button size="sm" variant="ghost" onClick={() => call("add:cancelPrepare", { id: plan.id })}>
              <X className="size-3.5" aria-hidden /> {t("Annuler", "Cancel")}
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => void run()}>
              <Wand2 className="size-4" aria-hidden /> {t("Préparer le modèle", "Prepare the model")}
            </Button>
            <span className="text-xs text-muted-foreground">{t("Le code Python n'est pas lancé : l'app reprend le modèle et ses réglages, pour la sécurité de ceux qui l'installeront.", "The Python code isn't run: the app takes the model and its settings, for the safety of those who install it.")}</span>
          </div>
        )}
        {error && <p className="mt-2 text-xs font-semibold">{error}</p>}
      </div>
    </Card>
  );
}
