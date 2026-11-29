import type { Entitlement } from "@prisma/client";
import { db } from "../db";
import { addInterval } from "@/lib/pricing";

/**
 * Droits d'usage. Toute exécution d'une IA consomme une unité : quota de la
 * période OU crédit prépayé. Jamais d'usage illimité sans contrôle de coût.
 */

export function isEntitlementActive(e: Entitlement, now = new Date()): boolean {
  return !e.revokedAt && e.startsAt <= now && (e.endsAt === null || e.endsAt > now);
}

/** Remet le quota à zéro quand la période mensuelle est écoulée. */
async function rollPeriod(e: Entitlement, now: Date): Promise<Entitlement> {
  if (!e.periodEnd || e.periodEnd > now || e.quotaLimit == null) return e;
  let start = e.periodEnd;
  let end = addInterval(start, "MONTH");
  while (end <= now) [start, end] = [end, addInterval(end, "MONTH")];
  if (e.endsAt && end > e.endsAt) end = e.endsAt;
  // Mise à jour conditionnelle : une seule requête concurrente réinitialise.
  await db.entitlement.updateMany({
    where: { id: e.id, periodEnd: e.periodEnd },
    data: { quotaUsed: 0, periodStart: start, periodEnd: end },
  });
  return db.entitlement.findUniqueOrThrow({ where: { id: e.id } });
}

export async function usableEntitlements(userId: string, productId: string, now = new Date()) {
  const list = await db.entitlement.findMany({
    where: { userId, productId, revokedAt: null },
    orderBy: [{ endsAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    include: { plan: true },
  });
  const active = [];
  for (const e of list) {
    if (!isEntitlementActive(e, now)) continue;
    active.push({ ...(await rollPeriod(e, now)), plan: e.plan });
  }
  return active;
}

export type Reservation = { entitlementId: string; mode: "quota" | "credits"; units: number };

/**
 * Réserve `units` unités de façon atomique (UPDATE conditionnel) : impossible
 * de dépasser le quota ou de passer les crédits sous zéro, même en parallèle.
 * Ordre : quota d'abonnement/licence/gratuit d'abord, puis crédits prépayés.
 */
export async function reserveUnits(userId: string, productId: string, units = 1): Promise<Reservation | null> {
  const ents = await usableEntitlements(userId, productId);
  for (const e of ents) {
    if (e.quotaLimit != null && e.quotaUsed + units <= e.quotaLimit) {
      const n = await db.$executeRaw`
        UPDATE "Entitlement" SET "quotaUsed" = "quotaUsed" + ${units}
        WHERE id = ${e.id} AND "quotaUsed" + ${units} <= "quotaLimit"`;
      if (n === 1) return { entitlementId: e.id, mode: "quota", units };
    }
  }
  for (const e of ents) {
    if (e.credits >= BigInt(units)) {
      const n = await db.$executeRaw`
        UPDATE "Entitlement" SET "credits" = "credits" - ${units}
        WHERE id = ${e.id} AND "credits" >= ${units}`;
      if (n === 1) return { entitlementId: e.id, mode: "credits", units };
    }
  }
  return null;
}

/** Rend les unités réservées quand l'exécution a échoué (l'utilisateur ne paie pas une erreur). */
export async function releaseUnits(r: Reservation): Promise<void> {
  if (r.mode === "quota") {
    await db.$executeRaw`UPDATE "Entitlement" SET "quotaUsed" = GREATEST("quotaUsed" - ${r.units}, 0) WHERE id = ${r.entitlementId}`;
  } else {
    await db.$executeRaw`UPDATE "Entitlement" SET "credits" = "credits" + ${r.units} WHERE id = ${r.entitlementId}`;
  }
}

export async function hasAccess(userId: string, productId: string): Promise<boolean> {
  return (await usableEntitlements(userId, productId)).length > 0;
}
