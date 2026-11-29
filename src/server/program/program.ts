import { z } from "zod";
import type { ProgramApplication, ProgramTrack } from "@prisma/client";
import { db } from "../db";
import { audit } from "../audit";
import { env } from "../env";
import { sendEmail } from "../mail";
import { rateLimit } from "../rate-limit";
import { getSetting } from "../settings";
import { affiliateSummary, getOrCreateReferralCode } from "../affiliate/affiliate";

export class ProgramError extends Error {
  constructor(public readonly code: string, public readonly status = 422) {
    super(code);
  }
}

const REAPPLY_DAYS = 30;
const REDEEM_DAYS = 14;
const RESERVED_CODES = new Set(["ADMIN", "AIREVEAL", "AI_REVEAL", "REVEAL", "SUPPORT", "AIMARKET", "OFFICIEL", "OFFICIAL", "STAFF", "TEAM", "EQUIPE", "TEST", "NULL", "UNDEFINED"]);

const urlSchema = z
  .string()
  .trim()
  .max(300)
  .url()
  .refine((u) => /^https:\/\//i.test(u), "https");

export const applySchema = z.object({
  track: z.enum(["CREATOR", "AMBASSADOR"]),
  links: z.array(urlSchema).min(1).max(3),
  audience: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  languages: z.array(z.enum(["fr", "en", "es", "de", "it", "pt", "ar", "other"])).min(1).max(8),
  message: z.string().trim().min(20).max(1500),
  acceptTerms: z.literal(true),
});

const addMonths = (d: Date, months: number) => {
  const r = new Date(d);
  r.setMonth(r.getMonth() + months);
  return r;
};

export async function programSettings() {
  const [enabled, founderSlots, founderBps, founderMonths, ambassadorBps, ambassadorMonths, standardBps, affiliateBps, holdDays] = await Promise.all([
    getSetting("program.enabled"),
    getSetting("program.founder_slots"),
    getSetting("program.founder_commission_bps"),
    getSetting("program.founder_months"),
    getSetting("program.ambassador_bps"),
    getSetting("program.ambassador_months"),
    getSetting("commission.standard_bps"),
    getSetting("affiliate.platform_bps"),
    getSetting("affiliate.hold_days"),
  ]);
  const referralDiscountBps = await getSetting("program.referral_discount_bps");
  const founderTaken = await db.programApplication.count({ where: { track: "CREATOR", status: "ACCEPTED" } });
  return {
    enabled,
    standardCommissionBps: standardBps,
    standardAffiliateBps: affiliateBps,
    holdDays,
    founder: { slots: founderSlots, taken: founderTaken, left: Math.max(0, founderSlots - founderTaken), commissionBps: Math.min(founderBps, standardBps), months: founderMonths },
    ambassador: { bps: Math.min(ambassadorBps, standardBps), months: ambassadorMonths, buyerDiscountBps: referralDiscountBps },
  };
}

const publicApplication = (a: ProgramApplication) => ({
  id: a.id,
  track: a.track,
  status: a.status,
  links: a.links,
  audience: a.audience,
  languages: a.languages,
  message: a.message,
  reviewNote: a.status === "REJECTED" ? a.reviewNote : null,
  reviewedAt: a.reviewedAt,
  benefitsUntil: a.benefitsUntil,
  createdAt: a.createdAt,
  canReapplyAt: a.status === "REJECTED" && a.reviewedAt ? new Date(a.reviewedAt.getTime() + REAPPLY_DAYS * 86_400_000) : null,
});

export async function programOverview(userId: string) {
  const [settings, applications, user] = await Promise.all([
    programSettings(),
    db.programApplication.findMany({ where: { userId } }),
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { createdAt: true, referredBy: { select: { id: true } } } }),
  ]);
  const ambassador = applications.find((a) => a.track === "AMBASSADOR" && a.status === "ACCEPTED");
  let referral = null;
  if (ambassador) {
    const [summary, creators] = await Promise.all([
      affiliateSummary(userId),
      db.referral.count({ where: { referrerId: userId, referred: { creator: { isNot: null } } } }),
    ]);
    const totals = Object.fromEntries(Object.entries(summary.totals).map(([cur, v]) => [cur, Object.fromEntries(Object.entries(v).map(([k, n]) => [k, n.toString()]))]));
    referral = {
      code: summary.code.code,
      link: `${env().APP_URL}/r/${summary.code.code}`,
      clicks: summary.code.clicks,
      signups: summary.referrals,
      creators,
      conversions: summary.conversions,
      totals,
    };
  }
  const paidOrders = await db.order.count({ where: { buyerId: userId, status: "PAID", total: { gt: 0n } } });
  const canRedeem = !user.referredBy && paidOrders === 0 && Date.now() - user.createdAt.getTime() < REDEEM_DAYS * 86_400_000;
  return {
    settings,
    applications: applications.map(publicApplication),
    referral,
    redeem: { allowed: canRedeem, alreadyReferred: Boolean(user.referredBy), days: REDEEM_DAYS },
  };
}

export async function apply(userId: string, raw: unknown) {
  if (!(await getSetting("program.enabled"))) throw new ProgramError("program_closed", 403);
  const limit = await rateLimit(`program:apply:${userId}`, 10, 86_400_000);
  if (!limit.allowed) throw new ProgramError("rate_limited", 429);
  const input = applySchema.parse(raw);
  const existing = await db.programApplication.findUnique({ where: { userId_track: { userId, track: input.track } } });
  if (existing?.status === "PENDING") throw new ProgramError("application_pending", 409);
  if (existing?.status === "ACCEPTED") throw new ProgramError("already_member", 409);
  if (existing?.status === "REJECTED" && existing.reviewedAt && Date.now() - existing.reviewedAt.getTime() < REAPPLY_DAYS * 86_400_000) {
    throw new ProgramError("reapply_too_soon", 409);
  }
  if (input.track === "CREATOR") {
    const s = await programSettings();
    if (s.founder.left <= 0) throw new ProgramError("program_full", 409);
  }
  const data = {
    links: [...new Set(input.links)],
    audience: input.audience ?? null,
    languages: [...new Set(input.languages)],
    message: input.message,
    status: "PENDING" as const,
    reviewNote: null,
    reviewedById: null,
    reviewedAt: null,
    benefitsUntil: null,
  };
  const app = existing
    ? await db.programApplication.update({ where: { id: existing.id }, data })
    : await db.programApplication.create({ data: { userId, track: input.track, ...data } });
  await audit({ action: "program.applied", actorId: userId, targetType: "program_application", targetId: app.id, metadata: { track: input.track } });
  return publicApplication(app);
}

export async function withdraw(userId: string, track: ProgramTrack) {
  const app = await db.programApplication.findUnique({ where: { userId_track: { userId, track } } });
  if (!app || app.status !== "PENDING") throw new ProgramError("application_not_pending", 409);
  const updated = await db.programApplication.update({ where: { id: app.id }, data: { status: "WITHDRAWN" } });
  await audit({ action: "program.withdrawn", actorId: userId, targetType: "program_application", targetId: app.id });
  return publicApplication(updated);
}

export async function activeFounder(creatorUserId: string, at = new Date()): Promise<boolean> {
  const n = await db.programApplication.count({ where: { userId: creatorUserId, track: "CREATOR", status: "ACCEPTED", benefitsUntil: { gt: at } } });
  return n > 0;
}

export async function activeAmbassador(userId: string, at = new Date()): Promise<boolean> {
  const n = await db.programApplication.count({ where: { userId, track: "AMBASSADOR", status: "ACCEPTED", benefitsUntil: { gt: at } } });
  return n > 0;
}

export async function commissionFor(creatorUserId: string): Promise<number> {
  const standard = await getSetting("commission.standard_bps");
  if (!(await activeFounder(creatorUserId))) return standard;
  return Math.min(standard, await getSetting("program.founder_commission_bps"));
}

export async function referralDiscountBpsFor(referrerId: string, at = new Date()): Promise<number> {
  if (!(await activeAmbassador(referrerId, at))) return 0;
  return getSetting("program.referral_discount_bps");
}

export async function platformAffiliateBpsFor(referrerId: string, orderCommissionBps: number, at = new Date()): Promise<number> {
  const standard = await getSetting("affiliate.platform_bps");
  const bps = (await activeAmbassador(referrerId, at)) ? Math.max(standard, await getSetting("program.ambassador_bps")) : standard;
  return Math.min(bps, orderCommissionBps);
}

const reviewSchema = z.object({ decision: z.enum(["ACCEPT", "REJECT"]), note: z.string().trim().max(500).optional() });

export async function reviewApplication(adminId: string, id: string, raw: unknown) {
  const { decision, note } = reviewSchema.parse(raw);
  const app = await db.programApplication.findUnique({ where: { id }, include: { user: { select: { email: true, emailVerifiedAt: true, locale: true, displayName: true } } } });
  if (!app) throw new ProgramError("not_found", 404);
  if (app.status !== "PENDING") throw new ProgramError("application_not_pending", 409);
  const now = new Date();
  let benefitsUntil: Date | null = null;
  if (decision === "ACCEPT") {
    const months = await getSetting(app.track === "CREATOR" ? "program.founder_months" : "program.ambassador_months");
    benefitsUntil = addMonths(now, months);
  }
  const updated = await db.$transaction(async (tx) => {
    if (decision === "ACCEPT" && app.track === "CREATOR") {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('program:founder'))`;
      const taken = await tx.programApplication.count({ where: { track: "CREATOR", status: "ACCEPTED" } });
      if (taken >= (await getSetting("program.founder_slots"))) throw new ProgramError("program_full", 409);
    }
    return tx.programApplication.update({
      where: { id },
      data: { status: decision === "ACCEPT" ? "ACCEPTED" : "REJECTED", reviewNote: note ?? null, reviewedById: adminId, reviewedAt: now, benefitsUntil },
    });
  });
  if (decision === "ACCEPT" && app.track === "AMBASSADOR") await getOrCreateReferralCode(app.userId);
  await audit({ action: decision === "ACCEPT" ? "program.accepted" : "program.rejected", actorId: adminId, targetType: "program_application", targetId: id, metadata: { track: app.track } });
  if (app.user.email && app.user.emailVerifiedAt) {
    await sendEmail({ to: app.user.email, ...decisionText(app.user.locale, app.user.displayName, app.track, decision === "ACCEPT", note) }).catch(() => undefined);
  }
  return publicApplication(updated);
}

function decisionText(locale: string, name: string, track: ProgramTrack, accepted: boolean, note?: string) {
  const en = locale === "en";
  const program = track === "CREATOR" ? (en ? "Founding creators" : "Créateurs fondateurs") : en ? "Ambassadors" : "Ambassadeurs";
  if (en) {
    return {
      subject: accepted ? `Welcome to the ${program} program` : `Your ${program} application`,
      text: accepted
        ? `Hello ${name},\n\nYour application to the ${program} program has been accepted. Open the app, "Creator program" tab, to see your benefits${track === "AMBASSADOR" ? " and your referral link" : ""}.\n`
        : `Hello ${name},\n\nYour application to the ${program} program was not accepted this time.${note ? `\n\nReason: ${note}` : ""}\n\nYou can apply again in ${REAPPLY_DAYS} days.\n`,
    };
  }
  return {
    subject: accepted ? `Bienvenue dans le programme ${program}` : `Votre candidature au programme ${program}`,
    text: accepted
      ? `Bonjour ${name},\n\nVotre candidature au programme ${program} est acceptée. Ouvrez l'app, onglet « Programme créateur », pour voir vos avantages${track === "AMBASSADOR" ? " et votre lien de parrainage" : ""}.\n`
      : `Bonjour ${name},\n\nVotre candidature au programme ${program} n'a pas été retenue cette fois.${note ? `\n\nMotif : ${note}` : ""}\n\nVous pourrez candidater à nouveau dans ${REAPPLY_DAYS} jours.\n`,
  };
}

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{4,16}$/);

export async function setVanityCode(userId: string, raw: unknown) {
  if (!(await activeAmbassador(userId))) throw new ProgramError("not_ambassador", 403);
  const limit = await rateLimit(`program:code:${userId}`, 5, 86_400_000);
  if (!limit.allowed) throw new ProgramError("rate_limited", 429);
  const parsed = codeSchema.safeParse((raw as { code?: unknown } | null)?.code);
  if (!parsed.success) throw new ProgramError("referral_code_invalid");
  const code = parsed.data;
  if (RESERVED_CODES.has(code)) throw new ProgramError("code_reserved");
  const current = await getOrCreateReferralCode(userId);
  if (current.code === code) return { code };
  try {
    await db.referralCode.update({ where: { userId }, data: { code } });
  } catch {
    throw new ProgramError("code_taken", 409);
  }
  await audit({ action: "program.code_changed", actorId: userId, targetType: "referral_code", targetId: current.id, metadata: { from: current.code, to: code } });
  return { code };
}

export async function redeemCode(userId: string, raw: unknown) {
  const limit = await rateLimit(`program:redeem:${userId}`, 10, 3_600_000);
  if (!limit.allowed) throw new ProgramError("rate_limited", 429);
  const parsed = codeSchema.safeParse((raw as { code?: unknown } | null)?.code);
  if (!parsed.success) throw new ProgramError("referral_code_invalid");
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { createdAt: true, referredBy: { select: { id: true } } } });
  if (user.referredBy) throw new ProgramError("already_referred", 409);
  if (Date.now() - user.createdAt.getTime() > REDEEM_DAYS * 86_400_000) throw new ProgramError("redeem_too_late", 409);
  if ((await db.order.count({ where: { buyerId: userId, status: "PAID", total: { gt: 0n } } })) > 0) throw new ProgramError("redeem_too_late", 409);
  const ref = await db.referralCode.findUnique({ where: { code: parsed.data } });
  if (!ref) throw new ProgramError("code_unknown", 404);
  if (ref.userId === userId) throw new ProgramError("own_code", 409);
  try {
    await db.referral.create({ data: { referrerId: ref.userId, referredUserId: userId } });
  } catch {
    throw new ProgramError("already_referred", 409);
  }
  await audit({ action: "program.code_redeemed", actorId: userId, targetType: "referral_code", targetId: ref.id });
  return { ok: true };
}

export async function listApplications(status: "PENDING" | "ACCEPTED" | "REJECTED" | "WITHDRAWN" = "PENDING") {
  return db.programApplication.findMany({
    where: { status },
    orderBy: { createdAt: status === "PENDING" ? "asc" : "desc" },
    take: 200,
    include: {
      user: {
        select: {
          id: true,
          displayName: true,
          email: true,
          createdAt: true,
          wallets: { select: { address: true }, take: 1 },
          creator: { select: { handle: true, _count: { select: { products: true } } } },
          _count: { select: { referrals: true } },
        },
      },
    },
  });
}

export async function isFounder(userId: string): Promise<boolean> {
  return (await db.programApplication.count({ where: { userId, track: "CREATOR", status: "ACCEPTED" } })) > 0;
}
