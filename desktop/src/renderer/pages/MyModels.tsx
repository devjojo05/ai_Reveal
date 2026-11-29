import { useCallback, useEffect, useState } from "react";
import { Copy, FileBox, Link2, Pencil, Play, Plus, ShieldCheck, Trash2, Upload, X } from "lucide-react";
import type { Nav } from "../App";
import type { PersonalModelInfo } from "../../shared/ipc";
import { bytes, call, copy, ERRORS, errorText, on } from "../lib";
import { Alert, Button, Card, Input, Progress } from "../ui";
import { useToast } from "../toast";
import { t } from "../i18n";

type Dl = { id: string; done: number; total: number; state: "downloading" | "done" | "error"; error?: string; name: string };

/**
 * « Mes modèles » : vos propres fichiers GGUF, pour vous servir en privé, sans publication.
 * Trois façons de les ajouter : choisir un fichier, le glisser dans la fenêtre, ou coller un lien
 * Hugging Face. Ils ne passent pas par la vérification de la plateforme (indiqué).
 */
export function MyModels({ nav }: { nav: Nav }) {
  const toast = useToast();
  const [list, setList] = useState<PersonalModelInfo[]>([]);
  const [url, setUrl] = useState("");
  const [sha, setSha] = useState("");
  const [showUrl, setShowUrl] = useState(false);
  const [downloads, setDownloads] = useState<Record<string, Dl>>({});
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => call<PersonalModelInfo[]>("personal:list").then(setList, (e) => setError(errorText(e))), []);
  useEffect(() => {
    void load();
    const reload = () => void load();
    window.addEventListener("aimarket-personal", reload);
    const off = on<Dl>("personal:progress", (p) => {
      setDownloads((d) => ({ ...d, [p.id]: p }));
      if (p.state === "done") {
        toast(t(`« ${p.name} » téléchargé : prêt à l'emploi.`, `"${p.name}" downloaded: ready to use.`), "success");
        void load();
        setTimeout(() => setDownloads((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== p.id))), 1500);
      } else if (p.state === "error") toast(`${t("Téléchargement de", "Download of")} « ${p.name} » : ${ERRORS[p.error ?? ""] ?? p.error}`, "warning");
    });
    return () => {
      window.removeEventListener("aimarket-personal", reload);
      off();
    };
  }, [load, toast]);

  const addFiles = async () => {
    setError(null);
    try {
      const added = await call<PersonalModelInfo[]>("personal:pickFile");
      if (added.length) toast(t(`${added.length} modèle(s) ajouté(s).`, `${added.length} model(s) added.`), "success");
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const addUrl = async () => {
    setError(null);
    try {
      if (sha.trim() && !/^[0-9a-fA-F]{64}$/.test(sha.trim())) return setError(t("Empreinte SHA-256 invalide : 64 caractères hexadécimaux.", "Invalid SHA-256: 64 hexadecimal characters."));
      await call("personal:addUrl", { url: url.trim(), ...(sha.trim() ? { sha256: sha.trim() } : {}) });
      setUrl("");
      setSha("");
      setShowUrl(false);
      toast(t("Téléchargement lancé : il continue même si vous changez de page.", "Download started: it continues even if you change page."));
    } catch (e) {
      setError(errorText(e));
    }
  };

  const active = Object.values(downloads).filter((d) => d.state === "downloading");

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{t("Mes modèles", "My models")}</h2>
          <p className="text-xs text-muted-foreground">{t("Vos fichiers GGUF, pour vous seul : rien n'est publié ni envoyé. Glissez un fichier dans la fenêtre pour l'ajouter.", "Your GGUF files, for you only: nothing is published or sent. Drag a file into the window to add it.")}</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => void addFiles()}><FileBox className="size-3.5" aria-hidden /> {t("Fichier du PC", "File on this PC")}</Button>
          <Button size="sm" variant="outline" onClick={() => setShowUrl((v) => !v)}><Link2 className="size-3.5" aria-hidden /> {t("Lien Hugging Face", "Hugging Face link")}</Button>
        </div>
      </div>
      {showUrl && (
        <form
          className="mt-4 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void addUrl();
          }}
        >
          <Input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://huggingface.co/…/resolve/main/modele-Q4_K_M.gguf" className="flex-1 font-mono text-xs" />
          <Button size="sm" type="submit" disabled={!url.trim()}><Plus className="size-3.5" aria-hidden /> {t("Télécharger", "Download")}</Button>
        </form>
      )}
      {showUrl && (
        <Input value={sha} onChange={(e) => setSha(e.target.value)} placeholder={t("Empreinte SHA-256 attendue (facultatif, affichée par Hugging Face) : le fichier est refusé s'il diffère", "Expected SHA-256 (optional, shown by Hugging Face): the file is refused if it differs")} className="mt-2 w-full font-mono text-xs" />
      )}
      {showUrl && <p className="mt-2 text-xs text-muted-foreground">{t("Lien vers un fichier .gguf en https. Un lien de page Hugging Face (…/blob/…) est converti automatiquement. Comment choisir :", "Link to a .gguf file over https. A Hugging Face page link (…/blob/…) is converted automatically. How to choose:")} <button className="underline underline-offset-2" onClick={() => nav.go({ name: "guide", section: "trouver" })}>{t("guide", "guide")}</button>.</p>}
      {error && <div className="mt-3"><Alert tone="danger">{error}</Alert></div>}
      {active.map((d) => (
        <div key={d.id} className="mt-4 flex items-center gap-3">
          <div className="flex-1"><Progress value={d.total ? d.done / d.total : 0.02} label={`${d.name} · ${bytes(d.done)}${d.total ? ` / ${bytes(d.total)}` : ""}`} /></div>
          <Button size="sm" variant="ghost" onClick={() => call("personal:cancel", { id: d.id })}><X className="size-3.5" aria-hidden /> {t("Annuler", "Cancel")}</Button>
        </div>
      ))}
      {list.length > 0 && (
        <ul className="mt-4 flex flex-col divide-y divide-line-soft border-t border-line-soft">
          {list.map((m) => (
            <li key={m.id} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                {editing?.id === m.id ? (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      await call("personal:rename", { id: m.id, name: editing.name });
                      setEditing(null);
                      await load();
                    }}
                  >
                    <Input autoFocus value={editing.name} onChange={(e) => setEditing({ id: m.id, name: e.target.value })} onBlur={() => setEditing(null)} className="h-8 w-72 text-sm" />
                  </form>
                ) : (
                  <p className="truncate text-sm font-medium">{m.name}</p>
                )}
                <p className="truncate text-xs text-muted-foreground" title={m.path}>{bytes(m.size)} · {m.source === "url" ? t("téléchargé", "downloaded") : m.path}</p>
                {m.meta && <p className="truncate text-xs text-muted-foreground">{[m.meta.architecture, m.meta.quantization, m.meta.contextLength ? `${t("contexte", "context")} ${m.meta.contextLength}` : null, m.meta.license ? `${t("licence", "licence")} ${m.meta.license}` : null].filter(Boolean).join(" · ")}</p>}
                {m.sha256 && (
                  <button
                    className="flex items-center gap-1 font-mono text-[11px] text-muted-foreground hover:text-foreground"
                    title={t("Empreinte SHA-256 : comparez-la avec celle de Hugging Face (copier)", "SHA-256: compare it with Hugging Face's (copy)")}
                    onClick={async () => {
                      await copy(m.sha256!);
                      toast(t("Empreinte copiée.", "Fingerprint copied."), "success");
                    }}
                  >
                    <ShieldCheck className="size-3" aria-hidden /> sha256 {m.sha256.slice(0, 16)}… <Copy className="size-3" aria-hidden />
                  </button>
                )}
              </div>
              <Button size="sm" onClick={() => nav.go({ name: "personal", id: m.id, title: m.name })}><Play className="size-3.5" aria-hidden /> {t("Lancer", "Open")}</Button>
              <Button size="sm" variant="ghost" title={t("Publier ce modèle", "Publish this model")} onClick={() => nav.go({ name: "publish" })}><Upload className="size-3.5" aria-hidden /></Button>
              <Button size="sm" variant="ghost" title={t("Renommer", "Rename")} onClick={() => setEditing({ id: m.id, name: m.name })}><Pencil className="size-3.5" aria-hidden /></Button>
              <Button
                size="sm"
                variant="ghost"
                title={t("Retirer", "Remove")}
                onClick={async () => {
                  if (!window.confirm(m.source === "url" ? t(`Retirer « ${m.name} » et supprimer le fichier téléchargé ?`, `Remove "${m.name}" and delete the downloaded file?`) : t(`Retirer « ${m.name} » de la liste ? Le fichier reste sur votre disque.`, `Remove "${m.name}" from the list? The file stays on your disk.`))) return;
                  await call("personal:remove", { id: m.id });
                  await load();
                }}
              >
                <Trash2 className="size-3.5" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
