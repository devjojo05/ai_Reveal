import type { AppEvent, Channel } from "../shared/ipc";
import { lang, locale, t } from "./i18n";

/** Accès au processus principal (pont du preload). L'interface n'a aucun autre accès au système. */
declare global {
  interface Window {
    aimarket: {
      invoke(channel: Channel, payload?: unknown): Promise<{ ok: true; data: unknown } | { ok: false; error: { code: string; message: string } }>;
      on(event: AppEvent, cb: (payload: unknown) => void): () => void;
      dropped(files: File[]): Promise<import("../shared/ipc").DroppedFile[]>;
    };
  }
}

export class BridgeError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

export async function call<T>(channel: Channel, payload?: unknown): Promise<T> {
  const r = await window.aimarket.invoke(channel, payload);
  if (!r.ok) throw new BridgeError(r.error.code, r.error.message);
  return r.data as T;
}

export const on = <T>(event: AppEvent, cb: (payload: T) => void) => window.aimarket.on(event, cb as (p: unknown) => void);

const DECIMALS: Record<string, number> = { USDC: 6, SOL: 9 };

/** Montant en unités mineures → « 4,90 USDC » / « 4.90 USDC » (au moins 2 décimales, sans zéros inutiles). */
export function money(minor: string | number, currency: string): string {
  const d = DECIMALS[currency] ?? 2;
  const s = BigInt(minor).toString().padStart(d + 1, "0");
  const whole = s.slice(0, -d) || "0";
  const frac = s.slice(-d).replace(/0+$/, "").padEnd(2, "0");
  return `${Number(whole).toLocaleString(locale())}${lang() === "fr" ? "," : "."}${frac} ${currency}`;
}

export function bytes(n: number): string {
  const fr = lang() === "fr";
  if (n >= 2 ** 30) return `${(n / 2 ** 30).toFixed(1).replace(".", fr ? "," : ".")} ${fr ? "Go" : "GB"}`;
  if (n >= 2 ** 20) return `${Math.round(n / 2 ** 20)} ${fr ? "Mo" : "MB"}`;
  return `${Math.max(1, Math.round(n / 1024))} ${fr ? "Ko" : "KB"}`;
}

export const date = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" });
export const num = (n: number) => n.toLocaleString(locale());

/** Messages d'erreur, dans les deux langues (codes renvoyés par le processus principal ou le serveur). */
const MESSAGES: Record<string, [string, string]> = {
  network: ["Serveur injoignable. Vérifiez votre connexion ou l'adresse du serveur (Réglages).", "Server unreachable. Check your connection or the server address (Settings)."],
  unauthorized: ["Session expirée : reconnectez-vous.", "Session expired: please sign in again."],
  solana_not_configured: ["Les paiements Solana ne sont pas encore configurés sur ce serveur (Configuration requise).", "Solana payments are not configured on this server yet (configuration required)."],
  no_access: ["Accès requis : obtenez une offre de cette IA.", "Access required: get a plan for this AI."],
  licence_expired: ["Licence expirée : connectez-vous à Internet pour la renouveler.", "Licence expired: connect to the Internet to renew it."],
  licence_signature_invalid: ["Licence invalide : elle n'a pas été signée par la plateforme.", "Invalid licence: it was not signed by the platform."],
  manifest_signature_invalid: ["Paquet refusé : signature de la plateforme invalide.", "Package refused: invalid platform signature."],
  file_hash_mismatch: ["Fichier téléchargé différent de celui validé par la plateforme : refusé et supprimé.", "Downloaded file differs from the one approved by the platform: refused and deleted."],
  package_revoked: ["Cette version a été retirée par l'équipe.", "This version was withdrawn by the team."],
  device_revoked: ["Cet appareil a été retiré de votre compte.", "This device was removed from your account."],
  too_many_devices: ["Nombre maximal d'appareils atteint : retirez-en un dans Réglages.", "Maximum number of devices reached: remove one in Settings."],
  not_installed: ["Installez d'abord l'IA.", "Install the AI first."],
  clock_rollback: ["L'horloge de ce PC semble avoir été reculée : connectez-vous à Internet pour renouveler la licence.", "This PC's clock seems to have been set back: connect to the Internet to renew the licence."],
  insecure_server: ["Adresse refusée : le serveur doit être en https (sauf en local).", "Address refused: the server must use https (except locally)."],
  insecure_download: ["Fichier refusé : son adresse n'est pas sécurisée (https obligatoire).", "File refused: its address is not secure (https required)."],
  path_not_picked: ["Choisissez le fichier ou le dossier avec le bouton prévu.", "Choose the file or folder with the button provided."],
  url_not_allowed: ["Lien non autorisé.", "Link not allowed."],
  run_timeout: ["L'IA n'a pas répondu à temps : elle a été arrêtée.", "The AI did not answer in time: it was stopped."],
  invalid_output: ["Réponse de l'IA refusée : format non autorisé.", "AI answer refused: format not allowed."],
  reauth_required: ["Action sensible : confirmez dans le navigateur avec votre wallet.", "Sensitive action: confirm in the browser with your wallet."],
  denied: ["Connexion refusée dans le navigateur.", "Sign-in denied in the browser."],
  expired: ["Demande expirée : recommencez.", "Request expired: try again."],
  model_missing: ["Choisissez le fichier du modèle (.gguf).", "Choose the model file (.gguf)."],
  folder_missing: ["Choisissez le dossier de l'IA.", "Choose the AI's folder."],
  variant_unknown: ["Variante inconnue pour ce paquet.", "Unknown variant for this package."],
  preset_unknown: ["Mode inconnu pour cette IA.", "Unknown mode for this AI."],
  json_schema_invalid: ["Schéma JSON invalide : vérifiez la syntaxe.", "Invalid JSON schema: check the syntax."],
  content_refused: ["Contenu refusé par la vérification automatique.", "Content refused by automatic verification."],
  package_distributed: ["Cette version a déjà été distribuée : elle ne peut plus être supprimée.", "This version has already been distributed: it can no longer be deleted."],
  version_not_found: ["Version introuvable.", "Version not found."],
  package_not_approved: ["Seule une version validée et signée peut être redistribuée.", "Only an approved, signed version can be redistributed."],
  session_closed: ["Session fermée : relancez l'IA.", "Session closed: start the AI again."],
  not_gguf: ["Ce n'est pas un modèle GGUF (le fichier doit se terminer par .gguf et commencer par « GGUF »).", "This is not a GGUF model (the file must end with .gguf and start with \"GGUF\")."],
  file_too_large: ["Fichier trop volumineux.", "File too large."],
  canceled: ["Téléchargement annulé.", "Download canceled."],
  hash_mismatch: ["Empreinte SHA-256 différente de celle attendue : fichier supprimé.", "SHA-256 differs from the expected value: file deleted."],
  wipe_confirm: ["Confirmation requise.", "Confirmation required."],
  update_not_signed: ["Mise à jour non signée par la plateforme : téléchargez-la depuis le site.", "Update not signed by the platform: download it from the website."],
  update_hash_mismatch: ["Installateur téléchargé différent de celui annoncé : supprimé, rien n'a été installé.", "Downloaded installer differs from the announced one: deleted, nothing was installed."],
  update_invalid: ["Annonce de mise à jour invalide.", "Invalid update announcement."],
  no_update: ["Aucune mise à jour disponible.", "No update available."],
};

/** Accès par code : ERRORS[code] renvoie le message dans la langue choisie (ou undefined). */
export const ERRORS: Record<string, string> = new Proxy({} as Record<string, string>, {
  get: (_t, k: string) => (MESSAGES[k] ? t(MESSAGES[k][0], MESSAGES[k][1]) : undefined),
});

export function errorText(e: unknown): string {
  if (e instanceof BridgeError) return ERRORS[e.code] ?? e.message;
  return e instanceof Error ? e.message : String(e);
}

export const serverAsset = (server: string, url: string | null | undefined) => (!url ? null : url.startsWith("/") ? `${server}${url}` : url);

/** Copie dans le presse-papiers (par le processus principal : la page n'y a pas accès). */
export const copy = (text: string) => call("app:copy", { text });
