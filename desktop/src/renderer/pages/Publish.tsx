import { useEffect, useRef, useState } from "react";
import { ChevronDown, FileBox, FolderGit2, FolderOpen, History, Play, Plus, Trash2, Upload, X } from "lucide-react";
import { DROP_EVENT, type Nav } from "../App";
import { ADJUSTABLE, type Adjustable, type DroppedFile, type ModelMeta, type PersonalModelInfo, type PublishForm, type RunUi, type Source } from "../../shared/ipc";
import { bytes, call, errorText, on } from "../lib";
import { Alert, Badge, Button, Card, Field, Input, PageTitle, Progress, Select, Textarea, VerificationBadge } from "../ui";
import { Chat, type ChatSession } from "../Chat";
import { useToast } from "../toast";
import { t } from "../i18n";
import { explain } from "./Add";

const TYPES = ["LLM", "CHATBOT", "ASSISTANT", "CODE", "AGENT", "IMAGE", "AUDIO", "VOICE", "VIDEO", "PRODUCTIVITY", "AUTOMATION", "CUSTOM_MODEL", "WORKFLOW", "API"];
type PlanRow = PublishForm["plans"][number];
type PubEvent = { type: string; message: string; done?: number; total?: number; status?: string; packageStatus?: string | null };

interface ProjectInfo { folder: string; name: string; version: string; runtime: string; plans: number }
interface MyProduct { id: string; name: string; status: string; delivery?: string; activeVersion: { version: string } | null }
interface Versions {
  owners: number;
  devices: number;
  versions: { id: string; version: string; active: boolean; createdAt: string; verification: "auto" | "manual" | null; package: { status: string; reviewNote: string | null; decidedBy: string | null; installs: number } | null }[];
}

const STATUS = (): Record<string, string> => ({ DRAFT: t("Brouillon", "Draft"), PENDING_REVIEW: t("Vérification en cours", "Being verified"), PUBLISHED: t("Publié", "Published"), REJECTED: t("Refusé", "Rejected"), SUSPENDED: t("Suspendu", "Suspended"), UNPUBLISHED: t("Dépublié", "Unpublished") });
const PKG = (): Record<string, string> => ({ UPLOADING: t("envoi inachevé", "upload unfinished"), CHECKING: t("vérification en cours", "being verified"), CHECK_FAILED: t("refusée", "rejected"), IN_REVIEW: t("en attente d'un administrateur", "waiting for an admin"), APPROVED: t("validée et signée", "approved and signed"), REJECTED: t("refusée", "rejected"), REVOKED: t("retirée", "withdrawn") });
const ADJ_LABEL = (): Record<Adjustable, string> => ({ temperature: t("Température", "Temperature"), topP: "Top P", topK: "Top K", minP: "Min P", repeatPenalty: t("Pénalité de répétition", "Repetition penalty"), maxTokens: t("Longueur maximale", "Maximum length"), seed: t("Graine", "Seed"), systemPrompt: t("Instructions (prompt système)", "Instructions (system prompt)") });

const num = (s: string) => (s.trim() === "" ? undefined : Number(s.replace(",", ".")));
const slugId = (s: string, i: number) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || `mode-${i + 1}`;

function VersionList({ productId }: { productId: string }) {
  const [v, setV] = useState<Versions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => call<Versions>("studio:versions", { productId }).then(setV, (e) => setError(errorText(e)));
  useEffect(() => void load(), [productId]);
  if (error) return <p className="py-2 text-xs font-medium">{error}</p>;
  if (!v) return <p className="py-2 text-xs text-muted-foreground">{t("Chargement…", "Loading…")}</p>;
  return (
    <div className="mt-2 flex flex-col gap-1 pb-2">
      <p className="text-xs text-muted-foreground">{v.owners} {t("propriétaire(s)", "owner(s)")} · {v.devices} {t("appareil(s) installé(s)", "installed device(s)")}</p>
      {v.versions.map((x) => (
        <div key={x.id} className="flex flex-wrap items-center gap-2 text-xs">
          <span className={`font-mono ${x.active ? "font-semibold" : ""}`}>{x.active ? "● " : "  "}v{x.version}</span>
          <span>{x.package ? PKG()[x.package.status] ?? x.package.status : "—"}</span>
          <VerificationBadge level={x.verification} />
          {x.package && <span className="text-muted-foreground">{x.package.installs} {t("installation(s)", "install(s)")}</span>}
          {x.package?.status === "APPROVED" && !x.active && (
            <Button size="sm" variant="ghost" onClick={async () => { try { await call("studio:rollback", { productId, version: x.version }); await load(); } catch (e) { setError(errorText(e)); } }}>
              {t("Redistribuer cette version", "Redistribute this version")}
            </Button>
          )}
          {x.package?.reviewNote && x.package.status !== "APPROVED" && <span className="basis-full text-muted-foreground">{x.package.reviewNote}</span>}
        </div>
      ))}
    </div>
  );
}

export function Publish({ nav, source }: { nav: Nav; source?: Source }) {
  const isCreator = nav.info.user?.roles.includes("CREATOR") ?? false;
  const toast = useToast();
  const [runtime, setRuntime] = useState<"llama.cpp" | "web">("llama.cpp");
  const [variants, setVariants] = useState<{ path: string; label: string; size: number; meta?: ModelMeta | null; error?: string }[]>([]);
  const [folder, setFolder] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "", tagline: "", description: "", type: "LLM", systemPrompt: "", contextSize: "8192", minVramGb: "", version: "1.0.0", entry: "index.js", input: "text", output: "text",
    hosting: "", storeHandle: "", storeName: "", temperature: "0.7", topP: "", topK: "", minP: "", repeatPenalty: "", maxTokens: "", seed: "", stop: "", starters: "", jsonSchema: "",
    license: "", licenseUrl: "", baseModel: "", languages: "", intendedUse: "", limitations: "",
  });
  const [adjustable, setAdjustable] = useState<Adjustable[]>(["temperature", "maxTokens"]);
  const [presets, setPresets] = useState<{ label: string; systemPrompt: string }[]>([]);
  const [plans, setPlans] = useState<PlanRow[]>([{ name: t("Essai", "Trial"), kind: "FREE" }, { name: t("Licence", "Licence"), kind: "ONE_TIME", price: "4.90", currency: "USDC" }]);
  const [submit, setSubmit] = useState(true);
  const [advanced, setAdvanced] = useState(false);
  const [log, setLog] = useState<PubEvent[]>([]);
  const [progress, setProgress] = useState<{ label: string; value: number } | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mine, setMine] = useState<MyProduct[]>([]);
  const [openVersions, setOpenVersions] = useState<string | null>(null);
  const [trial, setTrial] = useState<ChatSession | null>(null);
  const [trialBusy, setTrialBusy] = useState(false);
  const trialRef = useRef<string | null>(null);
  const [personal, setPersonal] = useState<PersonalModelInfo[]>([]);
  const [project, setProject] = useState<ProjectInfo | null>(null);

  const addVariants = async (picked: { path: string; size: number; name?: string }[]) => {
    const read = await Promise.all(picked.map(async (p) => {
      try {
        return { p, meta: await call<ModelMeta>("studio:inspect", { path: p.path }) };
      } catch (e) {
        return { p, meta: null, error: errorText(e) };
      }
    }));
    setVariants((l) => [...l, ...read.filter(({ p }) => !l.some((x) => x.path === p.path)).map(({ p, meta, error: err }) => ({ path: p.path, size: p.size, meta, error: err, label: p.name ?? (meta?.quantization ? `${meta.quantization}` : p.path.split(/[\\/]/).pop()!.replace(/\.gguf$/i, "")) }))].slice(0, 8));
    const first = read.find((r) => r.meta)?.meta;
    if (first) {
      const pretty = first.name ? first.name.replace(/[-_]+/g, " ").trim() : "";
      setForm((f) => ({
        ...f,
        name: f.name || pretty,
        tagline: f.tagline || (pretty ? t(`${pretty}, sur votre PC et hors ligne`, `${pretty}, on your PC and offline`) : ""),
        license: f.license || first.license || "",
        contextSize: first.contextLength && Number(f.contextSize) > first.contextLength ? String(first.contextLength) : f.contextSize,
      }));
      toast(t("Fichier lu : nom, licence et contexte pré-remplis (vérifiez-les).", "File read: name, licence and context pre-filled (check them)."), "success");
    }
    if (read.some((r) => !r.meta)) toast(t("Un fichier n'est pas un modèle GGUF valide (voir la liste).", "A file is not a valid GGUF model (see the list)."), "warning");
  };

  async function loadProject(dir?: string) {
    setError(null);
    try {
      const p = await call<ProjectInfo | null>("studio:pickProject", dir ? { folder: dir } : {});
      if (p) {
        setVariants([]);
        setFolder(null);
        setProject(p);
      }
    } catch (e) {
      setError(errorText(e));
    }
  }

  const reset = () => {
    setVariants([]);
    setFolder(null);
    setProject(null);
    setError(null);
  };

  const applySource = (src: Source) => {
    setError(null);
    if (src.kind === "convert") {
      nav.go({ name: "add", source: src });
    } else if (src.kind === "gguf") {
      setProject(null);
      setFolder(null);
      setRuntime("llama.cpp");
      const pf = src.prefill;
      if (pf) {
        const g = pf.generation;
        const str = (v: number | undefined, cur: string) => (v === undefined ? cur : String(v));
        const tagline = pf.description ? (/^(.{5,160}?[.!?])(\s|$)/.exec(pf.description)?.[1] ?? pf.description.slice(0, 157) + "…") : "";
        setForm((f) => ({
          ...f,
          name: pf.name || f.name,
          tagline: tagline || f.tagline,
          description: pf.description ?? f.description,
          license: pf.license ?? f.license,
          temperature: str(g.temperature, f.temperature),
          topP: str(g.topP, f.topP),
          topK: str(g.topK, f.topK),
          repeatPenalty: str(g.repeatPenalty, f.repeatPenalty),
          maxTokens: str(g.maxTokens, f.maxTokens),
        }));
      }
      void addVariants(src.files.map((f) => ({ path: f.path, size: f.size })));
    } else if (src.kind === "project") {
      void loadProject(src.folder);
    } else if (src.kind === "web") {
      setProject(null);
      setVariants([]);
      setRuntime("web");
      setFolder(src.folder);
      const base = src.folder.split(/[\\/]/).pop() ?? "";
      setForm((f) => ({ ...f, entry: src.entry, name: f.name || base.replace(/[-_]+/g, " ").trim() }));
    } else setError(`${src.name} : ${explain(src.reason, src.name).text}`);
  };

  const pick = async (dir: boolean) => {
    setError(null);
    try {
      const src = await call<Source | null>("add:pick", { folder: dir });
      if (src) applySource(src);
    } catch (e) {
      setError(errorText(e));
    }
  };

  useEffect(() => {
    call<PersonalModelInfo[]>("personal:list").then(setPersonal, () => undefined);
    if (source) applySource(source);
    const onDrop = (e: Event) => {
      const files = (e as CustomEvent<DroppedFile[]>).detail;
      call<Source>("add:detect", { paths: files.map((f) => f.path).slice(0, 8) }).then(applySource, (err) => setError(errorText(err)));
    };
    window.addEventListener(DROP_EVENT, onDrop);
    return () => window.removeEventListener(DROP_EVENT, onDrop);
  }, []);

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  useEffect(() => {
    if (isCreator) call<MyProduct[]>("studio:products").then(setMine, () => undefined);
    const off = on<PubEvent>("publish:event", (ev) => {
      if (ev.type === "progress") setProgress({ label: ev.message, value: ev.total ? (ev.done ?? 0) / ev.total : 1 });
      else setLog((l) => [...l, ev]);
    });
    return () => {
      off();
      if (trialRef.current) void call("run:close", { sessionId: trialRef.current });
    };
  }, [isCreator]);

  const presetList = () => presets.filter((p) => p.label.trim() && p.systemPrompt.trim()).map((p, i) => ({ id: slugId(p.label, i), label: p.label.trim(), systemPrompt: p.systemPrompt.trim() }));
  const starters = () => form.starters.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 6);
  const generation = () => ({
    temperature: num(form.temperature), topP: num(form.topP), topK: num(form.topK), minP: num(form.minP), repeatPenalty: num(form.repeatPenalty), maxTokens: num(form.maxTokens), seed: num(form.seed),
    stop: form.stop.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 8),
  });
  const parsedSchema = () => {
    if (!form.jsonSchema.trim()) return undefined;
    try {
      return JSON.parse(form.jsonSchema) as Record<string, unknown>;
    } catch {
      throw new Error(t("Schéma JSON invalide : vérifiez la syntaxe.", "Invalid JSON schema: check the syntax."));
    }
  };

  const paid = plans.some((p) => p.kind !== "FREE");
  const missing = [
    runtime === "llama.cpp" ? (!variants.length ? t("un fichier .gguf", "a .gguf file") : variants.some((v) => v.error) ? t("retirer le fichier qui n'est pas un GGUF valide", "remove the file that is not a valid GGUF") : null) : !folder ? t("le dossier de l'IA", "the AI folder") : null,
    paid && /\b(nc|non[-_ ]?commercial|research)\b/i.test(form.license) ? t("une licence commerciale (la licence non commerciale interdit les offres payantes)", "a commercial licence (a non-commercial licence forbids paid plans)") : null,
    form.name.trim().length < 2 ? t("un nom", "a name") : null,
    form.tagline.trim().length < 5 ? t("une accroche (5 caractères au moins)", "a tagline (at least 5 characters)") : null,
    form.description.trim().length < 20 ? t("une description (20 caractères au moins)", "a description (at least 20 characters)") : null,
    !isCreator && !/^[a-z0-9][a-z0-9-]{2,29}$/.test(form.storeHandle.trim()) ? t("l'identifiant de votre boutique", "your store handle") : null,
  ].filter(Boolean) as string[];

  const tryModel = async (path: string) => {
    setError(null);
    setTrialBusy(true);
    try {
      if (trialRef.current) await call("run:close", { sessionId: trialRef.current });
      const g = generation();
      const config = Object.fromEntries(Object.entries({
        contextSize: num(form.contextSize), systemPrompt: form.systemPrompt.trim() || undefined, ...g, stop: g.stop.length ? g.stop : undefined,
        userAdjustable: adjustable, presets: presetList().length ? presetList() : undefined, starters: starters(), jsonSchema: parsedSchema(),
      }).filter(([, v]) => v !== undefined));
      const s = await call<ChatSession & { ui: RunUi }>("studio:try", { modelPath: path, config });
      trialRef.current = s.sessionId;
      setTrial(s);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setTrialBusy(false);
    }
  };
  const closeTrial = async () => {
    if (trialRef.current) await call("run:close", { sessionId: trialRef.current });
    trialRef.current = null;
    setTrial(null);
  };

  const refreshMine = async () => {
    await nav.refresh();
    if (nav.info.user?.roles.includes("CREATOR")) setMine(await call<MyProduct[]>("studio:products"));
  };

  const publishProject = async () => {
    if (!project) return;
    setError(null);
    setLog([]);
    setRunning(true);
    try {
      await call("studio:publishProject", { folder: project.folder, submit });
      await refreshMine();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  const go = async () => {
    setError(null);
    setLog([]);
    setProgress(null);
    setRunning(true);
    try {
      await closeTrial();
      const card = form.license.trim()
        ? { license: form.license.trim(), licenseUrl: form.licenseUrl.trim() || undefined, baseModel: form.baseModel.trim() || undefined, languages: form.languages.split(",").map((s) => s.trim()).filter(Boolean), intendedUse: form.intendedUse.trim() || undefined, limitations: form.limitations.trim() || undefined }
        : undefined;
      const payload: PublishForm = {
        name: form.name.trim(),
        tagline: form.tagline.trim(),
        description: form.description.trim(),
        type: form.type,
        runtime,
        variants: runtime === "llama.cpp" ? variants.map((v) => ({ path: v.path, label: v.label })) : undefined,
        folder: folder ?? undefined,
        entry: form.entry,
        input: form.input as PublishForm["input"],
        output: form.output as PublishForm["output"],
        systemPrompt: runtime === "llama.cpp" && form.systemPrompt.trim() ? form.systemPrompt.trim() : undefined,
        contextSize: runtime === "llama.cpp" ? num(form.contextSize) : undefined,
        generation: runtime === "llama.cpp" ? generation() : undefined,
        userAdjustable: runtime === "llama.cpp" ? adjustable : undefined,
        presets: runtime === "llama.cpp" ? presetList() : undefined,
        starters: starters(),
        jsonSchema: runtime === "llama.cpp" && form.jsonSchema.trim() ? (parsedSchema(), form.jsonSchema) : undefined,
        card,
        minVramGb: num(form.minVramGb),
        version: form.version.trim(),
        plans,
        hostingBaseUrl: form.hosting.trim() || undefined,
        store: isCreator ? undefined : { handle: form.storeHandle.trim(), name: form.storeName.trim() || form.storeHandle.trim() },
        submit,
      };
      await call("studio:publish", { form: payload });
      toast(t("Publication terminée : voyez le résultat de la vérification ci-dessous.", "Publishing finished: see the verification result below."), "success");
      await refreshMine();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  const summary = log.find((l) => l.type === "summary");
  const chosen = Boolean(project || variants.length || folder);

  return (
    <div className="fade-in">
      <PageTitle
        title={t("Publier", "Publish")}
        subtitle={t("Le fichier est chiffré sur ce PC avant l'envoi, puis testé par la plateforme. S'il passe, il est en ligne avec le badge orange.", "The file is encrypted on this PC before upload, then tested by the platform. If it passes, it goes live with the orange badge.")}
      />
      <p className="-mt-5 mb-8 text-sm text-muted-foreground">
        {t("Première fois ?", "First time?")} <button className="underline underline-offset-2" onClick={() => nav.go({ name: "creator" })}>{t("Comment devenir créateur", "How to become a creator")}</button>
      </p>

      {mine.length > 0 && (
        <Card className="mb-8 p-5">
          <h2 className="mb-3 text-sm font-semibold">{t("Vos IA", "Your AIs")}</h2>
          <ul className="flex flex-col divide-y divide-line-soft text-sm">
            {mine.map((p) => (
              <li key={p.id} className="py-2">
                <div className="flex items-center justify-between gap-2">
                  <span>{p.name}</span>
                  <span className="flex items-center gap-2">
                    {p.activeVersion && <Badge>v{p.activeVersion.version}</Badge>}
                    <Badge tone={p.status === "PUBLISHED" ? "solid" : p.status === "REJECTED" ? "strong" : "dashed"}>{STATUS()[p.status] ?? p.status}</Badge>
                    {p.delivery !== "REMOTE" && (
                      <Button size="sm" variant="ghost" onClick={() => setOpenVersions((o) => (o === p.id ? null : p.id))}>
                        <History className="size-3.5" aria-hidden /> {t("Versions", "Versions")}
                      </Button>
                    )}
                  </span>
                </div>
                {openVersions === p.id && <VersionList productId={p.id} />}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">{t("Nouvelle version : gardez le même nom et augmentez le numéro de version. Une version refusée peut être renvoyée sous le même numéro.", "New version: keep the same name and increase the version number. A rejected version can be resent under the same number.")}</p>
        </Card>
      )}

      <div className="flex flex-col gap-8">
        <section className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">{t("1. Ce que vous publiez", "1. What you publish")}</h2>
            {chosen && <Button size="sm" variant="ghost" onClick={reset}>{t("Changer", "Change")}</Button>}
          </div>
          {!chosen && (
            <div className="flex flex-col items-start gap-3 border-2 border-dashed border-foreground p-6">
              <p className="text-sm">{t("Glissez-le ici, ou choisissez :", "Drop it here, or choose:")}</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void pick(false)}><FileBox className="size-4" aria-hidden /> {t("Un fichier", "A file")}</Button>
                <Button variant="outline" onClick={() => void pick(true)}><FolderOpen className="size-4" aria-hidden /> {t("Un dossier", "A folder")}</Button>
                {personal.length > 0 && (
                  <Select
                    className="h-10 text-sm"
                    value=""
                    onChange={(e) => {
                      const m = personal.find((x) => x.id === e.target.value);
                      if (m) {
                        setProject(null);
                        setFolder(null);
                        setRuntime("llama.cpp");
                        void addVariants([{ path: m.path, size: m.size, name: m.name }]);
                      }
                    }}
                  >
                    <option value="">{t("Un de mes modèles…", "One of my models…")}</option>
                    {personal.map((m) => <option key={m.id} value={m.id}>{m.name} · {bytes(m.size)}</option>)}
                  </Select>
                )}
              </div>
              <p className="text-xs text-muted-foreground">{t(".gguf, plusieurs tailles du même modèle, archive .zip, projet aimarket.json, ou dossier de code JavaScript / WebAssembly.", ".gguf, several sizes of the same model, .zip archive, aimarket.json project, or JavaScript / WebAssembly code folder.")}</p>
            </div>
          )}
          {project && (
            <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-semibold"><FolderGit2 className="size-4" aria-hidden /> {project.name}</p>
                <p className="mt-1 text-xs text-muted-foreground">v{project.version} · {project.runtime} · {project.plans} {t("offre(s)", "plan(s)")} · <span className="font-mono">{project.folder}</span></p>
                <p className="mt-1 text-xs text-muted-foreground">{t("Publié tel que décrit dans aimarket.json.", "Published as described in aimarket.json.")}</p>
              </div>
              <Button disabled={running} onClick={() => void publishProject()}><Upload className="size-4" aria-hidden /> {running ? t("Publication…", "Publishing…") : t("Publier ce projet", "Publish this project")}</Button>
            </Card>
          )}
          {!project && runtime === "llama.cpp" && variants.length > 0 && (
            <div className="flex flex-col gap-3">
              {variants.map((v, i) => (
                <div key={v.path} className="grid grid-cols-[1fr_200px_auto_auto] items-center gap-2">
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-xs" title={v.path}>{v.path.split(/[\/]/).pop()} · {bytes(v.size)}</span>
                    {v.meta && <span className="block truncate text-xs text-muted-foreground">{[v.meta.architecture, v.meta.quantization, v.meta.contextLength ? `${t("contexte", "context")} ${v.meta.contextLength}` : null, v.meta.license ? `${t("licence", "licence")} ${v.meta.license}` : t("licence non indiquée", "no licence listed"), v.meta.hasChatTemplate ? null : t("sans modèle de conversation", "no chat template")].filter(Boolean).join(" · ")}</span>}
                    {v.error && <span className="block text-xs font-semibold">{v.error}</span>}
                  </span>
                  <Input value={v.label} onChange={(e) => setVariants((l) => l.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} placeholder={t("Nom de la variante", "Variant name")} maxLength={60} className="h-8 text-xs" />
                  <Button size="sm" variant="outline" disabled={trialBusy} onClick={() => void tryModel(v.path)}><Play className="size-3.5" aria-hidden /> {t("Essayer", "Try")}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setVariants((l) => l.filter((_, j) => j !== i))} title={t("Retirer", "Remove")}><Trash2 className="size-3.5" aria-hidden /></Button>
                </div>
              ))}
              {trialBusy && <p className="text-xs text-muted-foreground">{t("Chargement du modèle sur ce PC…", "Loading the model on this PC…")}</p>}
              {trial && (
                <Card className="flex h-[480px] flex-col">
                  <div className="flex items-center justify-between border-b border-foreground px-4 py-2 text-sm">
                    <span className="font-medium">{t("Essai sur ce PC (avec les réglages du formulaire)", "Trial on this PC (with the form's settings)")}</span>
                    <Button size="sm" variant="ghost" onClick={() => void closeTrial()}><X className="size-3.5" aria-hidden /> {t("Fermer", "Close")}</Button>
                  </div>
                  <Chat session={trial} emptyText={t("Essai local : rien n'est envoyé. Modifiez les réglages puis relancez « Essayer ».", "Local trial: nothing is sent. Change the settings, then click \"Try\" again.")} />
                </Card>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => void pick(false)}><Plus className="size-3.5" aria-hidden /> {t("Ajouter une autre taille", "Add another size")}</Button>
                <span className="text-xs text-muted-foreground">{t("Plusieurs tailles (Q4 léger, Q8 précis…) : chaque acheteur reçoit celle qui convient à son PC.", "Several sizes (light Q4, precise Q8…): each buyer gets the one that suits their PC.")}</span>
              </div>
            </div>
          )}
          {!project && runtime === "web" && folder && (
            <div className="grid grid-cols-[auto_1fr] items-center gap-3">
              <span className="text-sm font-medium">{t("Dossier", "Folder")}</span>
              <span className="truncate font-mono text-xs text-muted-foreground">{folder}</span>
              <div className="col-span-2 grid grid-cols-3 gap-3">
                <Field label={t("Fichier d'entrée", "Entry file")}><Input value={form.entry} onChange={set("entry")} /></Field>
                <Field label={t("Entrée", "Input")}>
                  <Select value={form.input} onChange={set("input")}>
                    <option value="text">{t("Texte", "Text")}</option><option value="messages">{t("Conversation", "Conversation")}</option><option value="image">Image</option><option value="audio">Audio</option>
                  </Select>
                </Field>
                <Field label={t("Sortie", "Output")}>
                  <Select value={form.output} onChange={set("output")}>
                    <option value="text">{t("Texte", "Text")}</option><option value="image">Image</option><option value="audio">Audio</option><option value="json">JSON</option>
                  </Select>
                </Field>
              </div>
              <p className="col-span-2 text-xs text-muted-foreground">{t("La vérification automatique exécute votre code dans un navigateur sans réseau avec une entrée d'exemple : toute tentative de connexion vaut refus.", "Automatic verification runs your code in a browser with no network, with a sample input: any connection attempt means rejection.")}</p>
            </div>
          )}
        </section>

        {error && <Alert tone="danger">{error}</Alert>}

        {chosen && !project && (
          <>
        <section className="grid grid-cols-2 gap-4">
          <h2 className="col-span-2 font-semibold">{t("2. La fiche", "2. The listing")}</h2>
          <Field label={t("Nom", "Name")}><Input value={form.name} onChange={set("name")} maxLength={80} /></Field>
          <Field label={t("Type", "Type")}>
            <Select value={form.type} onChange={set("type")}>{TYPES.map((x) => <option key={x}>{x}</option>)}</Select>
          </Field>
          <div className="col-span-2"><Field label={t("Accroche", "Tagline")} hint={t("5 à 160 caractères", "5 to 160 characters")}><Input value={form.tagline} onChange={set("tagline")} maxLength={160} className="w-full" /></Field></div>
          <div className="col-span-2"><Field label={t("Description", "Description")} hint={t("20 caractères au moins : ce que fait l'IA, pour qui, ses limites", "At least 20 characters: what the AI does, for whom, its limits")}><Textarea value={form.description} onChange={set("description")} className="w-full" /></Field></div>
          {runtime === "llama.cpp" && <div className="col-span-2"><Field label={t("Instructions système (facultatif)", "System instructions (optional)")} hint={t("Comment l'IA doit se comporter. Testez-les avec « Essayer ».", "How the AI should behave. Test them with \"Try\".")}><Textarea value={form.systemPrompt} onChange={set("systemPrompt")} className="w-full" /></Field></div>}
          <div className="col-span-2"><Field label={t("Suggestions de départ (une par ligne, 6 au plus)", "Starter suggestions (one per line, 6 max)")} hint={t("Boutons affichés quand la conversation est vide", "Buttons shown when the conversation is empty")}><Textarea value={form.starters} onChange={set("starters")} className="min-h-16 w-full" /></Field></div>
          <Field label={t("Version", "Version")}><Input value={form.version} onChange={set("version")} /></Field>
          <Field label={t("Licence du modèle", "Model licence")} hint={paid ? t("Obligatoire pour vendre. Une licence non commerciale (NC) interdit les offres payantes.", "Required to sell. A non-commercial (NC) licence forbids paid plans.") : t("Ex. apache-2.0, mit, llama3.1", "E.g. apache-2.0, mit, llama3.1")}><Input value={form.license} onChange={set("license")} maxLength={80} placeholder="apache-2.0" /></Field>
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="font-semibold">{t("3. Les offres", "3. The plans")} <span className="text-sm font-normal text-muted-foreground">({t("en USDC ou SOL", "in USDC or SOL")})</span></h2>
          {plans.map((p, i) => (
            <div key={i} className="grid grid-cols-[1fr_160px_120px_100px_110px_auto] items-end gap-2">
              <Field label={t("Nom", "Name")}><Input value={p.name} onChange={(e) => setPlans((l) => l.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /></Field>
              <Field label={t("Modèle", "Model")}>
                <Select value={p.kind} onChange={(e) => setPlans((l) => l.map((x, j) => (j === i ? { ...x, kind: e.target.value as PlanRow["kind"] } : x)))}>
                  <option value="FREE">{t("Gratuit", "Free")}</option><option value="ONE_TIME">{t("Achat unique", "One-time")}</option><option value="SUBSCRIPTION">{t("Abonnement", "Subscription")}</option>
                </Select>
              </Field>
              <Field label={t("Prix", "Price")}><Input disabled={p.kind === "FREE"} value={p.kind === "FREE" ? "0" : p.price ?? ""} onChange={(e) => setPlans((l) => l.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} /></Field>
              <Field label={t("Devise", "Currency")}>
                <Select disabled={p.kind === "FREE"} value={p.currency ?? "USDC"} onChange={(e) => setPlans((l) => l.map((x, j) => (j === i ? { ...x, currency: e.target.value as "USDC" | "SOL" } : x)))}>
                  <option>USDC</option><option>SOL</option>
                </Select>
              </Field>
              <Field label={t("Période", "Period")}>
                <Select disabled={p.kind !== "SUBSCRIPTION"} value={p.interval ?? "MONTH"} onChange={(e) => setPlans((l) => l.map((x, j) => (j === i ? { ...x, interval: e.target.value as "MONTH" | "YEAR" } : x)))}>
                  <option value="MONTH">{t("Mois", "Month")}</option><option value="YEAR">{t("An", "Year")}</option>
                </Select>
              </Field>
              <Button variant="ghost" onClick={() => setPlans((l) => l.filter((_, j) => j !== i))} disabled={plans.length === 1} title={t("Retirer", "Remove")}><Trash2 className="size-4" aria-hidden /></Button>
            </div>
          ))}
          <div><Button variant="outline" size="sm" onClick={() => setPlans((l) => [...l, { name: `${t("Offre", "Plan")} ${l.length + 1}`, kind: "ONE_TIME", price: "9.90", currency: "USDC" }])}><Plus className="size-3.5" aria-hidden /> {t("Ajouter une offre", "Add a plan")}</Button></div>
          {paid && <p className="text-xs text-muted-foreground">{t("Une offre payante demande un wallet de réception (réglages du compte, sur le site).", "A paid plan needs a payout wallet (account settings, on the website).")}</p>}
        </section>

        <section className="border border-foreground">
          <button onClick={() => setAdvanced((v) => !v)} className="flex w-full items-center justify-between px-5 py-4 text-left">
            <span>
              <span className="font-semibold">{t("Options avancées", "Advanced options")}</span>
              <span className="block text-xs text-muted-foreground">{t("Modes, réglages de génération, réponses JSON, fiche du modèle détaillée, hébergement. Facultatif.", "Modes, generation settings, JSON answers, detailed model card, hosting. Optional.")}</span>
            </span>
            <ChevronDown className={`size-4 transition ${advanced ? "rotate-180" : ""}`} aria-hidden />
          </button>
          {advanced && (
            <div className="flex flex-col gap-8 border-t border-foreground p-5">
              {runtime === "llama.cpp" && (
                <div className="grid grid-cols-2 gap-4">
                  <h3 className="col-span-2 text-sm font-semibold">{t("Comportement", "Behaviour")}</h3>
                  <div className="col-span-2 flex flex-col gap-2">
                    <span className="text-sm font-medium">{t("Modes (préréglages au choix de l'utilisateur)", "Modes (presets the user can choose)")}</span>
                    {presets.map((p, i) => (
                      <div key={i} className="grid grid-cols-[200px_1fr_auto] items-start gap-2">
                        <Input value={p.label} onChange={(e) => setPresets((l) => l.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} placeholder={t("Nom du mode", "Mode name")} maxLength={60} />
                        <Textarea value={p.systemPrompt} onChange={(e) => setPresets((l) => l.map((x, j) => (j === i ? { ...x, systemPrompt: e.target.value } : x)))} placeholder={t("Instructions de ce mode", "Instructions for this mode")} className="min-h-16" />
                        <Button variant="ghost" onClick={() => setPresets((l) => l.filter((_, j) => j !== i))} title={t("Retirer", "Remove")}><Trash2 className="size-4" aria-hidden /></Button>
                      </div>
                    ))}
                    <div><Button size="sm" variant="outline" disabled={presets.length >= 12} onClick={() => setPresets((l) => [...l, { label: "", systemPrompt: "" }])}><Plus className="size-3.5" aria-hidden /> {t("Ajouter un mode", "Add a mode")}</Button></div>
                  </div>
                  <div className="col-span-2 grid grid-cols-4 gap-3">
                    <Field label={t("Contexte (jetons)", "Context (tokens)")}><Input type="number" value={form.contextSize} onChange={set("contextSize")} /></Field>
                    <Field label={t("Température", "Temperature")}><Input value={form.temperature} onChange={set("temperature")} placeholder="0.7" /></Field>
                    <Field label="Top P"><Input value={form.topP} onChange={set("topP")} placeholder="auto" /></Field>
                    <Field label="Top K"><Input value={form.topK} onChange={set("topK")} placeholder="auto" /></Field>
                    <Field label="Min P"><Input value={form.minP} onChange={set("minP")} placeholder="auto" /></Field>
                    <Field label={t("Pénalité de répétition", "Repetition penalty")}><Input value={form.repeatPenalty} onChange={set("repeatPenalty")} placeholder="1.1" /></Field>
                    <Field label={t("Longueur maximale", "Maximum length")}><Input value={form.maxTokens} onChange={set("maxTokens")} placeholder="auto" /></Field>
                    <Field label={t("Graine", "Seed")}><Input value={form.seed} onChange={set("seed")} placeholder={t("aléatoire", "random")} /></Field>
                  </div>
                  <div className="col-span-2"><Field label={t("Arrêter la réponse à ces textes (séparés par des virgules)", "Stop the answer at these texts (comma-separated)")}><Input value={form.stop} onChange={set("stop")} className="w-full" placeholder="###" /></Field></div>
                  <div className="col-span-2 flex flex-col gap-2">
                    <span className="text-sm font-medium">{t("Réglages modifiables par l'utilisateur", "Settings the user can change")}</span>
                    <div className="flex flex-wrap gap-x-5 gap-y-2">
                      {ADJUSTABLE.map((k) => (
                        <label key={k} className="flex items-center gap-2 text-sm">
                          <input type="checkbox" className="size-4" checked={adjustable.includes(k)} onChange={(e) => setAdjustable((l) => (e.target.checked ? [...l, k] : l.filter((x) => x !== k)))} /> {ADJ_LABEL()[k]}
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="col-span-2"><Field label={t("Réponses au format JSON imposé (facultatif)", "Enforced JSON answers (optional)")} hint={t('Schéma JSON d\'un objet, ex. {"type":"object","properties":{"résumé":{"type":"string"}}} : le moteur garantit des réponses conformes.', 'JSON schema of an object, e.g. {"type":"object","properties":{"summary":{"type":"string"}}}: the engine guarantees matching answers.')}><Textarea value={form.jsonSchema} onChange={set("jsonSchema")} className="min-h-16 w-full font-mono text-xs" /></Field></div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <h3 className="col-span-2 text-sm font-semibold">{t("Fiche du modèle détaillée", "Detailed model card")}</h3>
                <Field label={t("Lien vers la licence", "Licence link")}><Input value={form.licenseUrl} onChange={set("licenseUrl")} placeholder="https://…" /></Field>
                <Field label={t("Modèle de base", "Base model")}><Input value={form.baseModel} onChange={set("baseModel")} placeholder="Qwen2.5 0.5B Instruct" /></Field>
                <Field label={t("Langues (séparées par des virgules)", "Languages (comma-separated)")}><Input value={form.languages} onChange={set("languages")} placeholder="fr, en" /></Field>
                <Field label={t("Mémoire vidéo conseillée (Go)", "Recommended video memory (GB)")} hint={t("La vérification mesure aussi les besoins réels", "Verification also measures the real needs")}><Input type="number" value={form.minVramGb} onChange={set("minVramGb")} /></Field>
                <Field label={t("Usage prévu", "Intended use")}><Textarea value={form.intendedUse} onChange={set("intendedUse")} className="min-h-16" /></Field>
                <Field label={t("Limites connues", "Known limitations")}><Textarea value={form.limitations} onChange={set("limitations")} className="min-h-16" /></Field>
              </div>
              <div>
                <h3 className="mb-3 text-sm font-semibold">{t("Hébergement", "Hosting")}</h3>
                <Field label={t("Héberger les fichiers chez moi (facultatif)", "Host the files myself (optional)")} hint={t("Adresse https d'un dossier (ex. Hugging Face …/resolve/main) : vous y publierez les fichiers chiffrés (.aimenc) indiqués après le chiffrement. Vide : hébergé par la plateforme.", "https address of a folder (e.g. Hugging Face …/resolve/main): you will publish the encrypted files (.aimenc) listed after encryption there. Empty: hosted by the platform.")}>
                  <Input value={form.hosting} onChange={set("hosting")} placeholder="https://huggingface.co/…/resolve/main" className="w-full" />
                </Field>
              </div>
            </div>
          )}
        </section>

        <section className="grid grid-cols-2 gap-4">
          <h2 className="col-span-2 font-semibold">{t("4. Publier", "4. Publish")}</h2>
          {!isCreator && (
            <>
              <Field label={t("Identifiant de votre boutique", "Your store handle")} hint={t("3 à 30 caractères : a-z, 0-9, -", "3 to 30 characters: a-z, 0-9, -")}><Input value={form.storeHandle} onChange={set("storeHandle")} /></Field>
              <Field label={t("Nom de la boutique", "Store name")}><Input value={form.storeName} onChange={set("storeName")} /></Field>
            </>
          )}
          <label className="col-span-2 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={submit} onChange={(e) => setSubmit(e.target.checked)} className="size-4" /> {t("Publier dès que la vérification automatique est réussie", "Publish as soon as automatic verification succeeds")}
          </label>
        </section>

            {missing.length > 0 && <p className="text-sm text-muted-foreground">{t("Il manque", "Missing")} : {missing.join(", ")}.</p>}
            <div><Button onClick={go} disabled={running || missing.length > 0}><Upload className="size-4" aria-hidden /> {running ? t("Publication en cours…", "Publishing…") : t("Chiffrer et publier", "Encrypt and publish")}</Button></div>
          </>
        )}

        {(log.length > 0 || progress) && (
          <Card className="p-5">
            {progress && <div className="mb-4"><Progress value={progress.value} label={progress.label} /></div>}
            <ul className="flex flex-col gap-1 font-mono text-xs">
              {log.filter((l) => l.type !== "summary").map((l, i) => (
                <li key={i} className={l.type === "warn" ? "font-semibold" : ""}>{l.type === "warn" ? "! " : l.type === "ok" ? "✓ " : "→ "}{l.message}</li>
              ))}
            </ul>
            {summary && (
              <Alert tone={summary.packageStatus === "CHECK_FAILED" ? "danger" : summary.packageStatus === "IN_REVIEW" ? "warning" : "success"}>
                {summary.message} :{" "}
                {summary.packageStatus === "APPROVED"
                  ? t("vérification automatique réussie, version signée et distribuée (badge orange).", "automatic verification passed, version signed and distributed (orange badge).")
                  : summary.packageStatus === "IN_REVIEW"
                    ? t("un contrôle n'a pas pu être fait automatiquement : un administrateur décidera.", "a check could not run automatically: an admin will decide.")
                    : summary.packageStatus === "CHECK_FAILED"
                      ? t("refusée par la vérification automatique (détails ci-dessus). Corrigez puis republiez, même numéro de version possible.", "rejected by automatic verification (details above). Fix and publish again, same version number allowed.")
                      : summary.packageStatus === "CHECKING"
                        ? t("vérification automatique en cours.", "automatic verification in progress.")
                        : summary.packageStatus ?? summary.status}
                {summary.packageStatus === "CHECK_FAILED" && <> <button className="underline underline-offset-2" onClick={() => nav.go({ name: "guide", section: "refus" })}>{t("Comment corriger", "How to fix")}</button></>}
              </Alert>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}
