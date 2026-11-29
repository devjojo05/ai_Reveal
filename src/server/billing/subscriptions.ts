import { db } from "../db";
import { audit } from "../audit";
import { emitEvent } from "../developers/events";
import { addDays, addInterval } from "@/lib/pricing";
import { BillingError } from "./orders";
import { sendEmail } from "../mail";
import { env } from "../env";
import { brand } from "@/config/brand";

/**
 * Essai gratuit : accès immédiat pendant `trialDays`, sans paiement, une fois
 * par utilisateur et par produit. À la fin, l'utilisateur paie (carte ou
 * Solana) pour continuer ; sinon l'accès expire.
 */
export async function startTrial(userId: string, planId: string) {
  const plan = await db.plan.findUnique({ where: { id: planId }, include: { product: true } });
  if (!plan || !plan.active || plan.product.status !== "PUBLISHED") throw new BillingError("plan_unavailable", 404);
  if (plan.kind !== "SUBSCRIPTION" || plan.trialDays <= 0) throw new BillingError("no_trial");
  const already = await db.subscription.count({ where: { userId, productId: plan.productId } });
  if (already > 0) throw new BillingError("trial_already_used", 409);

  const now = new Date();
  const end = addDays(now, plan.trialDays);
  return db.$transaction(async (tx) => {
    const sub = await tx.subscription.create({
      data: {
        userId, productId: plan.productId, planId, status: "TRIALING", provider: "FREE",
        currentPeriodStart: now, currentPeriodEnd: end,
      },
    });
    await tx.entitlement.create({
      data: {
        userId, productId: plan.productId, planId, source: "SUBSCRIPTION", subscriptionId: sub.id,
        startsAt: now, endsAt: end, quotaLimit: plan.requestQuota, periodStart: now,
        periodEnd: end < addInterval(now, "MONTH") ? end : addInterval(now, "MONTH"), seats: plan.seats,
      },
    });
    const first = (await tx.entitlement.count({ where: { userId, productId: plan.productId } })) === 1;
    if (first) await tx.product.update({ where: { id: plan.productId }, data: { usersCount: { increment: 1 } } });
    await audit({ action: "billing.trial_started", actorId: userId, targetType: "subscription", targetId: sub.id }, tx);
    return sub;
  });
}

/**
 * Annulation par l'abonné : l'accès reste ouvert jusqu'à la fin de la période
 * payée, puis l'abonnement n'est pas renouvelé.
 */
export async function cancelSubscription(userId: string, subscriptionId: string, immediately = false) {
  const sub = await db.subscription.findUnique({ where: { id: subscriptionId } });
  if (!sub || sub.userId !== userId) throw new BillingError("subscription_invalid", 404);
  if (sub.status === "CANCELED" || sub.status === "EXPIRED") return sub;


  const now = new Date();
  const updated = await db.$transaction(async (tx) => {
    const s = await tx.subscription.update({
      where: { id: sub.id },
      data: immediately || sub.status === "TRIALING"
        ? { status: "CANCELED", canceledAt: now, cancelAtPeriodEnd: false, currentPeriodEnd: now }
        : { cancelAtPeriodEnd: true, canceledAt: now },
    });
    if (immediately || sub.status === "TRIALING") {
      await tx.entitlement.updateMany({ where: { subscriptionId: sub.id, revokedAt: null }, data: { endsAt: now } });
    }
    await audit({ action: "billing.subscription_canceled", actorId: userId, targetType: "subscription", targetId: sub.id, metadata: { immediately } }, tx);
    await emitEvent(tx, userId, "subscription.canceled", { subscriptionId: sub.id, effectiveAt: s.cancelAtPeriodEnd ? s.currentPeriodEnd.toISOString() : now.toISOString() });
    return s;
  });
  return updated;
}

/** Réactive un abonnement dont l'annulation était programmée (avant la fin de période). */
export async function resumeSubscription(userId: string, subscriptionId: string) {
  const sub = await db.subscription.findUnique({ where: { id: subscriptionId } });
  if (!sub || sub.userId !== userId) throw new BillingError("subscription_invalid", 404);
  if (!sub.cancelAtPeriodEnd || sub.currentPeriodEnd <= new Date()) throw new BillingError("not_resumable");
  return db.subscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: false, canceledAt: null } });
}

/**
 * Tâche périodique : passe en EXPIRED les abonnements arrivés à échéance et non
 * renouvelés (essais terminés, Solana prépayé non renouvelé, annulations).
 * Les abonnements sont prépayés (Solana) : l'abonné renouvelle en payant la période suivante.
 */
export async function expireSubscriptions(now = new Date()): Promise<number> {
  const due = await db.subscription.findMany({
    where: {
      currentPeriodEnd: { lt: now },
      status: { in: ["TRIALING", "ACTIVE", "PAST_DUE"] },
    },
  });
  for (const s of due) {
    await db.subscription.update({ where: { id: s.id }, data: { status: s.cancelAtPeriodEnd ? "CANCELED" : "EXPIRED" } });
  }
  return due.length;
}

/** Jours avant l'échéance où le rappel de renouvellement part. */
export const RENEWAL_REMINDER_DAYS = 3;

const reminderText = (locale: string, name: string, product: string, end: Date, link: string) => {
  const date = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "fr-FR", { dateStyle: "long" }).format(end);
  return locale === "en"
    ? { subject: `${product}: your subscription ends on ${date}`, text: `Hello ${name},\n\nYour ${product} subscription ends on ${date}. Payments are made in crypto, so nothing renews automatically: renew in the ai_Reveal app (Library → Renew) before that date to keep your access.\n${link}\n\nIf you do not wish to continue, simply ignore this email.\n\n${brand.name}` }
    : { subject: `${product} : votre abonnement se termine le ${date}`, text: `Bonjour ${name},\n\nVotre abonnement à ${product} se termine le ${date}. Les paiements se font en crypto, rien n'est donc prélevé automatiquement : renouvelez dans l'app ai_Reveal (Bibliothèque → Renouveler) avant cette date pour garder votre accès.\n${link}\n\nSi vous ne souhaitez pas continuer, ignorez simplement cet e-mail.\n\n${brand.name}` };
};

/**
 * Rappels de renouvellement (worker) : abonnements prépayés qui se terminent dans
 * les 3 jours, pour les comptes ayant un e-mail vérifié. Un seul rappel par période,
 * réservé atomiquement avant l'envoi (jamais deux e-mails si deux workers tournent).
 */
export async function sendRenewalReminders(now = new Date()): Promise<number> {
  const due = await db.subscription.findMany({
    where: {
      status: { in: ["ACTIVE", "TRIALING"] },
      cancelAtPeriodEnd: false,
      providerRef: null,
      currentPeriodEnd: { gt: now, lte: new Date(now.getTime() + RENEWAL_REMINDER_DAYS * 86_400_000) },
      user: { email: { not: null }, emailVerifiedAt: { not: null }, status: "ACTIVE" },
    },
    include: { user: { select: { email: true, displayName: true, locale: true } }, product: { select: { name: true, slug: true } } },
    take: 500,
  });
  let sent = 0;
  for (const s of due) {
    if (s.renewalRemindedFor?.getTime() === s.currentPeriodEnd.getTime()) continue;
    const { count } = await db.subscription.updateMany({
      where: { id: s.id, OR: [{ renewalRemindedFor: null }, { renewalRemindedFor: { not: s.currentPeriodEnd } }] },
      data: { renewalRemindedFor: s.currentPeriodEnd },
    });
    if (count !== 1) continue;
    await sendEmail({ to: s.user.email!, ...reminderText(s.user.locale, s.user.displayName, s.product.name, s.currentPeriodEnd, `${env().APP_URL}/download`) });
    sent++;
  }
  return sent;
}
