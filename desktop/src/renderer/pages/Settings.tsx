import { useEffect, useState } from "react";
import { Check, Cpu, FolderOpen, Keyboard, Languages, Laptop, MessageSquare, RefreshCw, Server, ShieldCheck, TriangleAlert } from "lucide-react";
import { LangContext, type Nav } from "../App";
import { call, date, errorText, num } from "../lib";
import { Alert, Badge, Button, Card, Field, Input, PageTitle } from "../ui";
import { lang, t } from "../i18n";
import { useToast } from "../toast";

interface Device { id: string; name: string; createdAt: string; lastSeenAt: string; revokedAt: string | null }

export function Settings({ nav }: { nav: Nav }) {
  const { info } = nav;
  const toast = useToast();
  const [server, setServer] = useState(info.serverUrl);
  const [devices, setDevices] = useState<Device[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [wipe, setWipe] = useState("");
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const wipeWord = t("EFFACER", "ERASE");

  const loadDevices = () => call<Device[]>("devices:list").then(setDevices, (e) => setError(errorText(e)));
  useEffect(() => void loadDevices(), []);

  const saveServer = async () => {
    setError(null);
    if (!window.confirm(t("Changer de serveur vous déconnecte. Continuer ?", "Changing server signs you out. Continue?"))) return;
    try {
      await call("settings:set", { serverUrl: server.trim() });
      await nav.refresh();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const checks: [boolean, string, string][] = [
    [info.signingConfigured, t("IA signées par la plateforme", "AI signed by the platform"), t("L'app n'exécute que des paquets signés et refuse tout fichier modifié.", "The app only runs signed packages and refuses any modified file.")],
    [info.encryptionAvailable, t("Clés protégées par Windows", "Keys protected by Windows"), t("La clé de votre compte et celle de cet appareil sont chiffrées par le système.", "Your account key and this device's key are encrypted by the system.")],
    [Boolean(info.deviceId), t("Appareil enregistré", "Device registered"), t("Les modèles achetés sont chiffrés pour cet appareil seulement.", "Purchased models are encrypted for this device only.")],
    [info.packaged, t("App installée verrouillée", "Installed app locked"), t("Pas d'outils de débogage, pas de fichiers de test.", "No debugging tools, no test files.")],
  ];

  return (
    <div className="fade-in flex flex-col gap-6">
      <PageTitle title={t("Réglages", "Settings")} />
      {error && <Alert tone="danger">{error}</Alert>}

      <Card className="p-5">
        <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold"><Languages className="size-4" aria-hidden /> {t("Langue", "Language")}</h2>
        <div className="flex gap-2">
          {([["fr", "Français"], ["en", "English"]] as const).map(([l, label]) => (
            <Button key={l} variant={lang() === l ? "primary" : "outline"} size="sm" onClick={() => LangContext.set(l)}>
              {lang() === l && <Check className="size-3.5" aria-hidden />} {label}
            </Button>
          ))}
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="size-4" aria-hidden /> {t("Sécurité de ce PC", "Security of this PC")}</h2>
        <ul className="flex flex-col gap-3 text-sm">
          {checks.map(([ok, title, detail]) => (
            <li key={title} className="flex gap-3">
              {ok ? <Check className="mt-0.5 size-4 shrink-0" aria-hidden /> : <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />}
              <span>
                <span className={ok ? "font-medium" : "font-semibold"}>{title}{ok ? "" : ` (${t("non actif", "not active")})`}</span>
                <span className="block text-xs text-muted-foreground">{detail}</span>
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-6 border-t border-line-soft pt-4">
          <p className="text-sm font-medium">{t("Effacer toutes les données de cet appareil", "Erase all data on this device")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t("PC perdu, prêté ou revendu : la clé du compte est révoquée, l'appareil retiré, les IA installées et les modèles téléchargés supprimés, puis l'app redémarre. Vos propres fichiers .gguf restent à leur place.", "Lost, lent or sold PC: the account key is revoked, the device removed, installed AIs and downloaded models deleted, then the app restarts. Your own .gguf files stay where they are.")}</p>
          <div className="mt-3 flex items-center gap-2">
            <Input value={wipe} onChange={(e) => setWipe(e.target.value)} placeholder={t(`Tapez ${wipeWord} pour confirmer`, `Type ${wipeWord} to confirm`)} className="h-9 w-64 text-sm" />
            <Button variant="danger" size="sm" disabled={wipe.trim().toUpperCase() !== wipeWord} onClick={async () => {
              try {
                await call("app:wipe", { confirm: true });
              } catch (e) {
                setError(errorText(e));
              }
            }}>
              {t("Tout effacer", "Erase everything")}
            </Button>
          </div>
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold"><MessageSquare className="size-4" aria-hidden /> {t("Conversations", "Conversations")}</h2>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={info.saveChats}
            onChange={async (e) => {
              try {
                await call("settings:set", { saveChats: e.target.checked });
                await nav.refresh();
              } catch (err) {
                setError(errorText(err));
              }
            }}
          />
          {t("Garder mes conversations sur ce PC", "Keep my conversations on this PC")}
        </label>
        <p className="mt-1 text-xs text-muted-foreground">{t("Elles restent sur ce PC, chiffrées par Windows, et ne sont jamais envoyées. Vous les retrouvez dans la colonne de gauche de chaque IA.", "They stay on this PC, encrypted by Windows, and are never sent. You'll find them in the left column of each AI.")}</p>
        <Button
          size="sm"
          variant="outline"
          className="mt-3"
          onClick={async () => {
            if (!window.confirm(t("Effacer toutes les conversations enregistrées sur ce PC ?", "Delete all conversations saved on this PC?"))) return;
            try {
              await call("chat:clear");
              toast(t("Conversations effacées.", "Conversations deleted."), "success");
            } catch (err) {
              setError(errorText(err));
            }
          }}
        >
          {t("Effacer toutes les conversations", "Delete all conversations")}
        </Button>
      </Card>

      <Card className="p-5">
        <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold"><Cpu className="size-4" aria-hidden /> {t("Ce PC", "This PC")}</h2>
        <dl className="grid grid-cols-[180px_1fr] gap-y-2 text-sm">
          <dt className="text-muted-foreground">{t("Accélération", "Acceleration")}</dt>
          <dd>{info.gpu?.backend === "cpu" ? t("Processeur uniquement", "Processor only") : info.gpu?.backend ?? "—"} {info.gpu?.devices.length ? `· ${info.gpu.devices.join(", ")}` : ""}</dd>
          <dt className="text-muted-foreground">{t("Mémoire vidéo", "Video memory")}</dt>
          <dd>{info.gpu?.vramGb != null ? `${num(info.gpu.vramGb)} ${t("Go", "GB")}` : "—"}</dd>
          <dt className="text-muted-foreground">{t("Mémoire vive", "Memory")}</dt>
          <dd>{num(info.ramGb)} {t("Go", "GB")}</dd>
          <dt className="text-muted-foreground">{t("Version de l'app", "App version")}</dt>
          <dd className="flex flex-wrap items-center gap-3">
            {info.version}
            <Button size="sm" variant="outline" onClick={async () => {
              setUpdateMsg(t("Recherche…", "Checking…"));
              const u = await nav.checkUpdate?.();
              setUpdateMsg(u ? t(`Version ${u.version} disponible : voir le bandeau en haut.`, `Version ${u.version} available: see the banner at the top.`) : t("Vous avez la dernière version.", "You have the latest version."));
              if (u) localStorage.removeItem("update-skip");
            }}>
              <RefreshCw className="size-3.5" aria-hidden /> {t("Rechercher une mise à jour", "Check for updates")}
            </Button>
            {updateMsg && <span className="text-xs text-muted-foreground">{updateMsg}</span>}
          </dd>
        </dl>
      </Card>

      <Card className="p-5">
        <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold"><FolderOpen className="size-4" aria-hidden /> {t("Dossier des modèles", "Models folder")}</h2>
        <p className="mb-3 break-all font-mono text-xs">{info.modelsDir}</p>
        <Button variant="outline" size="sm" onClick={async () => (await call("settings:pickModelsDir"), nav.refresh())}>{t("Changer de dossier", "Change folder")}</Button>
        <p className="mt-3 text-xs text-muted-foreground">{t("Les nouveaux téléchargements iront dans ce dossier. Les fichiers y restent chiffrés.", "New downloads go to this folder. Files stay encrypted there.")}</p>
      </Card>

      <Card className="p-5">
        <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold"><Laptop className="size-4" aria-hidden /> {t("Appareils du compte", "Account devices")}</h2>
        <ul className="flex flex-col divide-y divide-line-soft text-sm">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 py-2">
              <span>
                {d.name} {d.id === info.deviceId && <Badge tone="solid">{t("cet appareil", "this device")}</Badge>}
                <span className="block text-xs text-muted-foreground">{t("ajouté le", "added on")} {date(d.createdAt)} · {t("vu le", "last seen")} {date(d.lastSeenAt)}</span>
              </span>
              {d.revokedAt ? (
                <Badge tone="dashed">{t("retiré", "removed")}</Badge>
              ) : (
                d.id !== info.deviceId && (
                  <Button variant="danger" size="sm" onClick={async () => {
                    if (!window.confirm(t(`Retirer « ${d.name} » ? Il ne pourra plus ouvrir vos IA achetées.`, `Remove "${d.name}"? It will no longer be able to open your purchased AIs.`))) return;
                    await call("devices:revoke", { id: d.id }).catch((e) => setError(errorText(e)));
                    await loadDevices();
                  }}>{t("Retirer", "Remove")}</Button>
                )
              )}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">{t("Trois appareils au maximum. Un appareil retiré ne reçoit plus de clé ni de licence.", "Three devices at most. A removed device no longer receives keys or licences.")}</p>
      </Card>

      <Card className="p-5">
        <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold"><Keyboard className="size-4" aria-hidden /> {t("Raccourcis clavier", "Keyboard shortcuts")}</h2>
        <dl className="grid grid-cols-[140px_1fr] gap-y-1.5 text-sm">
          <dt className="font-mono text-xs">Ctrl K</dt><dd>{t("Recherche rapide", "Quick search")}</dd>
          <dt className="font-mono text-xs">Ctrl 1, 2, 3…</dt><dd>{t("Les onglets, dans l'ordre du menu", "The tabs, in menu order")}</dd>
          <dt className="font-mono text-xs">{t("Entrée", "Enter")}</dt><dd>{t("Envoyer un message (Maj+Entrée : nouvelle ligne)", "Send a message (Shift+Enter: new line)")}</dd>
          <dt className="font-mono text-xs">{t("Échap", "Esc")}</dt><dd>{t("Fermer la recherche", "Close the search")}</dd>
        </dl>
      </Card>

      <Card className="p-5">
        <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold"><Server className="size-4" aria-hidden /> {t("Serveur", "Server")}</h2>
        <div className="flex items-end gap-2">
          <Field label={t("Adresse", "Address")}><Input value={server} onChange={(e) => setServer(e.target.value)} className="w-96" /></Field>
          <Button variant="outline" onClick={() => void saveServer()} disabled={server.trim() === info.serverUrl}>{t("Enregistrer", "Save")}</Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{t("Changer de serveur vous déconnecte. Adresse en https obligatoire, sauf en local.", "Changing server signs you out. https address required, except locally.")}</p>
      </Card>
    </div>
  );
}
