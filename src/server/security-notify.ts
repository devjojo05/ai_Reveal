import { db } from "./db";
import { audit } from "./audit";
import { sendEmail } from "./mail";
import { env } from "./env";
import { brand } from "@/config/brand";

/**
 * Alertes de sécurité : chaque changement qui donne un nouvel accès au compte ou à son argent est
 * signalé par e-mail (si une adresse vérifiée est renseignée) et journalisé. Un utilisateur dont la
 * session a été volée l'apprend immédiatement.
 */
export type SecurityEvent = "wallet_linked" | "payout_wallet_changed" | "api_key_created" | "device_approved";

const TEXT: Record<SecurityEvent, { fr: string; en: string }> = {
  wallet_linked: { fr: "Un nouveau wallet a été lié à votre compte : il permet de s'y connecter.", en: "A new wallet was linked to your account: it can be used to sign in." },
  payout_wallet_changed: { fr: "Le wallet qui reçoit l'argent de vos ventes a changé.", en: "The wallet receiving your sales has changed." },
  api_key_created: { fr: "Une nouvelle clé API a été créée sur votre compte.", en: "A new API key was created on your account." },
  device_approved: { fr: "Un nouvel appareil ou terminal (app de bureau, CLI) a été autorisé sur votre compte.", en: "A new device or terminal (desktop app, CLI) was authorized on your account." },
};

export async function notifySecurity(userId: string, event: SecurityEvent, detail: string) {
  await audit({ action: `security.${event}`, actorId: userId, targetType: "user", targetId: userId, metadata: { detail: detail.slice(0, 120) } });
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true, emailVerifiedAt: true, displayName: true, locale: true } });
  if (!user?.email || !user.emailVerifiedAt) return;
  const en = user.locale === "en";
  const line = en ? TEXT[event].en : TEXT[event].fr;
  const when = new Date().toISOString().replace("T", " ").slice(0, 16);
  await sendEmail({
    to: user.email,
    subject: en ? `${brand.name}: security alert` : `${brand.name} : alerte de sécurité`,
    text: en
      ? `Hello ${user.displayName},\n\n${line}\nDetail: ${detail}\nDate (UTC): ${when}\n\nIf this was not you, sign in with your wallet right away, revoke unknown devices and API keys, and remove unknown wallets: ${env().APP_URL}/dashboard/security\n\n${brand.name}`
      : `Bonjour ${user.displayName},\n\n${line}\nDétail : ${detail}\nDate (UTC) : ${when}\n\nSi ce n'est pas vous, connectez-vous tout de suite avec votre wallet, révoquez les appareils et clés API inconnus, et retirez les wallets inconnus : ${env().APP_URL}/dashboard/security\n\n${brand.name}`,
  });
}
