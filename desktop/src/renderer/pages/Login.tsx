import { useEffect, useRef, useState } from "react";
import { Check, Copy, Cpu, ExternalLink, Lock, Server, ShieldCheck, Smartphone, Sparkles, Wallet } from "lucide-react";
import type { AppInfo, UserInfo } from "../../shared/ipc";
import { call, copy, ERRORS, errorText, on } from "../lib";
import { Alert, Button, Input } from "../ui";
import { lang, t } from "../i18n";
import { LangContext } from "../App";

interface Ticket { userCode: string; verificationUriComplete: string; qr: string; expiresIn: number }

/**
 * Connexion : l'app affiche un code ; on l'approuve avec son wallet dans le navigateur
 * (Phantom, Solflare) ou en scannant le QR avec un wallet mobile. Aucune phrase de
 * récupération, aucune clé privée de wallet ne passe par l'app.
 */
export function Login({ info, onDone }: { info: AppInfo; onDone: () => Promise<void> }) {
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [server, setServer] = useState(info.serverUrl);
  const [editServer, setEditServer] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  const [copied, setCopied] = useState(false);
  const [done, setDone] = useState(false);
  const deadline = useRef(0);

  useEffect(
    () =>
      on<{ ok: boolean; user?: UserInfo; error?: string }>("auth:done", (r) => {
        if (r.ok) {
          setDone(true);
          setTimeout(() => void onDone(), 700);
        } else {
          setTicket(null);
          setError(ERRORS[r.error ?? ""] ?? r.error ?? t("Connexion impossible", "Sign-in failed"));
        }
      }),
    [onDone],
  );

  // Compte à rebours de la validité du code.
  useEffect(() => {
    if (!ticket) return;
    const t = setInterval(() => setLeft(Math.max(0, Math.round((deadline.current - Date.now()) / 1000))), 1000);
    return () => clearInterval(t);
  }, [ticket]);

  const start = async () => {
    setError(null);
    setBusy(true);
    try {
      const tk = await call<Ticket>("auth:start");
      deadline.current = Date.now() + tk.expiresIn * 1000;
      setLeft(tk.expiresIn);
      setTicket(tk);
      try {
        await call("app:open", { url: tk.verificationUriComplete });
      } catch (e) {
        setError(t(`La page n'a pas pu s'ouvrir automatiquement (${errorText(e)}) : utilisez « Rouvrir la page » ou le QR.`, `The page could not open automatically (${errorText(e)}): use "Reopen the page" or the QR code.`));
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const saveServer = async () => {
    setServerError(null);
    const url = server.trim().replace(/\/+$/, "");
    if (!/^https?:\/\/[^\s/]+/.test(url)) return setServerError(t("Adresse invalide : elle commence par https://", "Invalid address: it starts with https://"));
    try {
      await call("settings:set", { serverUrl: url });
      setEditServer(false);
      await onDone();
    } catch (e) {
      setServerError(errorText(e));
    }
  };

  const mmss = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

  return (
    <div className="grid-lines flex h-full items-center justify-center overflow-y-auto p-8">
      <div className="fade-in grid w-full max-w-4xl grid-cols-[1fr_440px] border border-foreground bg-background shadow-offset">
        {/* Présentation */}
        <div className="flex flex-col justify-between gap-8 border-r border-foreground bg-foreground p-10 text-background">
          <div>
            <div className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center bg-background text-lg font-bold text-foreground">A</span>
              <span className="text-xl font-semibold tracking-tight">ai_Reveal</span>
              <span className="ml-auto flex border border-background text-xs">
                {(["fr", "en"] as const).map((l) => (
                  <button key={l} onClick={() => LangContext.set(l)} className={`px-2 py-1 font-medium uppercase ${lang() === l ? "bg-background text-foreground" : ""}`}>{l}</button>
                ))}
              </span>
            </div>
            <h1 className="mt-10 text-3xl font-semibold leading-tight tracking-tight">{t("Des IA qui tournent", "AI that runs")}<br />{t("sur votre PC.", "on your PC.")}</h1>
            <p className="mt-3 text-sm leading-relaxed opacity-80">{t("Choisissez une IA, elle s'installe et répond hors ligne. Vos conversations ne quittent jamais votre machine.", "Pick an AI: it installs and answers offline. Your conversations never leave your machine.")}</p>
          </div>
          <ul className="flex flex-col gap-4 text-sm">
            {[
              { icon: Cpu, t: t("Exécution locale", "Runs locally"), d: t("Carte graphique ou processeur, sans serveur.", "Graphics card or processor, no server.") },
              { icon: ShieldCheck, t: t("IA vérifiées", "Verified AI"), d: t("Chaque modèle est testé et signé par la plateforme.", "Every model is tested and signed by the platform.") },
              { icon: Lock, t: t("Votre wallet, votre compte", "Your wallet is your account"), d: t("Pas de mot de passe, pas d'e-mail obligatoire.", "No password, no e-mail required.") },
              { icon: Sparkles, t: t("Vos propres modèles", "Your own models"), d: t("Ajoutez un .gguf ou publiez votre IA en quelques clics.", "Add a .gguf or publish your AI in a few clicks.") },
            ].map((x) => (
              <li key={x.t} className="flex gap-3">
                <x.icon className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span><span className="font-medium">{x.t}</span><span className="block text-xs opacity-70">{x.d}</span></span>
              </li>
            ))}
          </ul>
        </div>

        {/* Connexion */}
        <div className="flex flex-col p-10">
          {done ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
              <span className="grid size-14 place-items-center bg-foreground text-background"><Check className="size-7" aria-hidden /></span>
              <p className="font-semibold">{t("Connecté", "Signed in")}</p>
              <p className="text-sm text-muted-foreground">{t("Ouverture de votre bibliothèque…", "Opening your library…")}</p>
            </div>
          ) : !ticket ? (
            <div className="flex flex-1 flex-col gap-5">
              <h2 className="text-lg font-semibold">{t("Se connecter", "Sign in")}</h2>
              <ol className="flex flex-col gap-3 text-sm">
                {[t("Cliquez sur le bouton : une page s'ouvre dans votre navigateur.", "Click the button: a page opens in your browser."), t("Connectez votre wallet (Phantom, Solflare) et signez.", "Connect your wallet (Phantom, Solflare) and sign."), t("Vérifiez le code, approuvez : l'app est connectée.", "Check the code, approve: the app is signed in.")].map((s, i) => (
                  <li key={s} className="flex gap-3">
                    <span className="grid size-6 shrink-0 place-items-center border border-foreground text-xs font-semibold">{i + 1}</span>
                    <span className="leading-relaxed">{s}</span>
                  </li>
                ))}
              </ol>
              {error && <Alert tone="danger">{error}</Alert>}
              <Button onClick={start} disabled={busy} className="h-12">
                <Wallet className="size-4" aria-hidden /> {busy ? t("Préparation…", "Preparing…") : t("Se connecter avec mon wallet", "Sign in with my wallet")}
              </Button>
              <p className="text-xs text-muted-foreground">
                {t("Pas encore de wallet ?", "No wallet yet?")}{" "}
                <button className="underline underline-offset-2" onClick={() => call("app:open", { url: "https://phantom.com/" }).catch(() => undefined)}>Phantom</button> {t("ou", "or")}{" "}
                <button className="underline underline-offset-2" onClick={() => call("app:open", { url: "https://solflare.com/" }).catch(() => undefined)}>Solflare</button>{t(", gratuits, en deux minutes.", ", free, in two minutes.")}
              </p>
              <p className="flex gap-2 text-xs leading-relaxed text-muted-foreground">
                <ShieldCheck className="size-4 shrink-0" aria-hidden />
                {t("L'app ne vous demandera jamais votre phrase de récupération. Elle reçoit seulement une clé révocable, après votre approbation.", "The app will never ask for your recovery phrase. It only receives a revocable key, after your approval.")}
              </p>
              <div className="mt-auto border-t border-line-soft pt-4 text-xs text-muted-foreground">
                {editServer ? (
                  <form
                    className="flex flex-col gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void saveServer();
                    }}
                  >
                    <label className="font-medium text-foreground" htmlFor="server">{t("Adresse du serveur", "Server address")}</label>
                    <div className="flex gap-2">
                      <Input id="server" autoFocus value={server} onChange={(e) => setServer(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (setEditServer(false), setServer(info.serverUrl))} className="h-9 flex-1 text-xs" />
                      <Button size="sm" type="submit">{t("Enregistrer", "Save")}</Button>
                      <Button size="sm" variant="ghost" type="button" onClick={() => (setEditServer(false), setServer(info.serverUrl), setServerError(null))}>{t("Annuler", "Cancel")}</Button>
                    </div>
                    {serverError && <p className="font-medium text-foreground">{serverError}</p>}
                  </form>
                ) : (
                  <button className="flex items-center gap-1 underline underline-offset-2" onClick={() => setEditServer(true)}>
                    <Server className="size-3" aria-hidden /> {t("Serveur", "Server")} : {info.serverUrl}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-1 flex-col gap-4 text-sm">
              <h2 className="text-lg font-semibold">{t("Approuvez dans le navigateur", "Approve in your browser")}</h2>
              <p className="leading-relaxed text-muted-foreground">{t("Vérifiez que la page affiche exactement ce code avant d'approuver :", "Check that the page shows exactly this code before approving:")}</p>
              <div className="flex items-stretch gap-2">
                <p className="flex-1 border border-foreground py-4 text-center font-mono text-3xl font-semibold tracking-[0.25em]">{ticket.userCode}</p>
                <button
                  className="flex w-14 items-center justify-center border border-foreground hover:bg-muted"
                  title={t("Copier le code", "Copy the code")}
                  onClick={async () => {
                    await copy(ticket.userCode);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
                </button>
              </div>
              {error && <Alert tone="warning">{error}</Alert>}
              <div className="flex items-center gap-4">
                <img src={ticket.qr} alt={t("QR de connexion", "Sign-in QR code")} className="size-32 border border-foreground" />
                <p className="flex gap-2 text-xs leading-relaxed text-muted-foreground">
                  <Smartphone className="size-4 shrink-0" aria-hidden /> {t("Sur téléphone : scannez avec Phantom ou Solflare (serveur public en https nécessaire).", "On a phone: scan with Phantom or Solflare (public https server required).")}
                </p>
              </div>
              <p className="caret text-xs text-muted-foreground">{t("En attente de votre approbation · code valable encore", "Waiting for your approval · code valid for")} {mmss}</p>
              <div className="mt-auto flex gap-2">
                <Button variant="outline" size="sm" onClick={() => call("app:open", { url: ticket.verificationUriComplete }).catch((e) => setError(errorText(e)))}>
                  <ExternalLink className="size-3.5" aria-hidden /> {t("Rouvrir la page", "Reopen the page")}
                </Button>
                <Button variant="ghost" size="sm" onClick={async () => (await call("auth:cancel"), setTicket(null), setError(null))}>
                  {t("Annuler", "Cancel")}
                </Button>
                {left === 0 && <Button size="sm" onClick={start}>{t("Nouveau code", "New code")}</Button>}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
