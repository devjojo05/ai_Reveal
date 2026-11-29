import type { AuthTokenPurpose } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { db } from "../db";
import { env } from "../env";
import { audit } from "../audit";
import { sendEmail } from "../mail";
import { rateLimit } from "../rate-limit";
import { getSetting } from "../settings";
import { generateToken, hashToken } from "../crypto/tokens";
import { brand } from "@/config/brand";
import { emailSchema, verifyEmailSchema } from "@/lib/validation/auth";
import { createSession } from "./sessions";
import { attachReferral } from "../affiliate/affiliate";
import { isValidAddress, verifyWalletSignature } from "../payments/solana";

/**
 * Authentification par wallet Solana (« Sign-In With Solana »).
 *
 * Il n'y a ni mot de passe ni compte tiers : le compte EST l'adresse du wallet.
 *  1. le serveur émet un message unique (nonce, domaine, date), valable 5 minutes ;
 *  2. le wallet le signe (aucune transaction, aucun frais) ;
 *  3. le serveur vérifie la signature ed25519, consomme le nonce (usage unique)
 *     puis ouvre une session. Le compte est créé à la première connexion.
 * L'e-mail est facultatif et ne sert qu'aux reçus et rappels.
 */

export type AuthErrorCode =
  | "validation"
  | "email_taken"
  | "account_suspended"
  | "token_invalid"
  | "rate_limited"
  | "signup_disabled"
  | "wallet_invalid"
  | "nonce_invalid"
  | "signature_invalid";

export class AuthError extends Error {
  constructor(
    public readonly code: AuthErrorCode,
    public readonly details?: Record<string, string>,
    public readonly retryAfter?: number,
  ) {
    super(code);
  }
}

const EMAIL_VERIFY_TTL_MS = 48 * 60 * 60 * 1000;
const NONCE_TTL_MS = 5 * 60 * 1000;

export interface RequestContext {
  /** Identifiant réseau du client (IP hachée) pour la limitation de débit. */
  clientKey: string;
  userAgent?: string | null;
  /** Code de parrainage lu dans le cookie d'affiliation, s'il existe. */
  referralCode?: string | null;
  locale?: "fr" | "en";
}

async function limitOrThrow(key: string, limit: number, windowMs: number) {
  const r = await rateLimit(key, limit, windowMs);
  if (!r.allowed) throw new AuthError("rate_limited", undefined, r.retryAfter);
}

export const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/* ─── Connexion par wallet ─────────────────────────────────────────── */

export function signInMessage(address: string, nonce: string, issuedAt: string): string {
  const url = new URL(env().APP_URL);
  return [
    `${url.host} vous demande de vous connecter avec votre compte Solana :`,
    address,
    "",
    `Connexion à ${brand.name}. Cette signature ne déclenche aucune transaction et ne coûte rien.`,
    "",
    `URI : ${url.origin}`,
    `Nonce : ${nonce}`,
    `Émis le : ${issuedAt}`,
  ].join("\n");
}

/** Étape 1 : message à signer pour une adresse. */
export async function walletChallenge(rawAddress: unknown, ctx: RequestContext) {
  await limitOrThrow(`wallet-challenge:${ctx.clientKey}`, 30, 10 * 60_000);
  const address = typeof rawAddress === "string" ? rawAddress.trim() : "";
  if (!isValidAddress(address)) throw new AuthError("wallet_invalid");
  const nonce = generateToken(16);
  const message = signInMessage(address, nonce, new Date().toISOString());
  await db.authToken.create({
    data: { purpose: "WALLET_NONCE", tokenHash: hashToken(nonce), payload: { address, message, login: true }, expiresAt: new Date(Date.now() + NONCE_TTL_MS) },
  });
  return { nonce, message };
}

/** Étape 2 : vérifie la signature et ouvre la session (crée le compte au premier passage). */
export async function walletSignIn(raw: { address?: unknown; nonce?: unknown; signature?: unknown }, ctx: RequestContext) {
  await limitOrThrow(`wallet-signin:${ctx.clientKey}`, 30, 10 * 60_000);
  const address = typeof raw.address === "string" ? raw.address.trim() : "";
  const nonce = typeof raw.nonce === "string" ? raw.nonce : "";
  const signature = typeof raw.signature === "string" ? raw.signature : "";
  if (!isValidAddress(address)) throw new AuthError("wallet_invalid");
  if (!nonce || nonce.length > 100 || !signature || signature.length > 200) throw new AuthError("nonce_invalid");

  // Nonce à usage unique, consommé atomiquement : une signature ne peut pas être rejouée.
  const tokenHash = hashToken(nonce);
  const { count } = await db.authToken.updateMany({
    where: { tokenHash, purpose: "WALLET_NONCE", userId: null, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  if (count !== 1) throw new AuthError("nonce_invalid");
  const token = await db.authToken.findUniqueOrThrow({ where: { tokenHash } });
  const payload = token.payload as { address?: string; message?: string; login?: boolean } | null;
  if (!payload?.login || payload.address !== address || !payload.message) throw new AuthError("nonce_invalid");
  if (!verifyWalletSignature(address, payload.message, signature)) throw new AuthError("signature_invalid");

  const link = await db.walletLink.findUnique({ where: { address }, include: { user: true } });
  let userId: string;
  let created = false;
  if (link) {
    if (link.user.status !== "ACTIVE") throw new AuthError("account_suspended");
    userId = link.userId;
    await db.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
  } else {
    if (!(await getSetting("signup.enabled"))) throw new AuthError("signup_disabled");
    try {
      const user = await db.user.create({
        data: {
          displayName: shortAddress(address),
          locale: ctx.locale ?? "fr",
          lastLoginAt: new Date(),
          roles: { create: { role: "USER" } },
          wallets: { create: { address, verifiedAt: new Date() } },
        },
      });
      userId = user.id;
      created = true;
    } catch (e) {
      // Deux premières connexions simultanées du même wallet : l'une crée, l'autre retrouve.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        userId = (await db.walletLink.findUniqueOrThrow({ where: { address } })).userId;
      } else throw e;
    }
    if (created) {
      await attachReferral(userId, ctx.referralCode);
      await audit({ action: "auth.signup", actorId: userId, targetType: "user", targetId: userId, metadata: { via: "wallet" } });
    }
  }
  await audit({ action: "auth.login", actorId: userId, targetType: "user", targetId: userId, metadata: { via: "wallet", address } });
  const session = await createSession(userId, ctx.userAgent);
  return { userId, created, session };
}

/* ─── E-mail facultatif (reçus, rappels) ───────────────────────────── */

async function issueToken(userId: string, purpose: AuthTokenPurpose, ttlMs: number): Promise<string> {
  await db.authToken.updateMany({ where: { userId, purpose, usedAt: null }, data: { usedAt: new Date() } });
  const token = generateToken();
  await db.authToken.create({ data: { userId, purpose, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + ttlMs) } });
  return token;
}

const verifyEmailText = (locale: string, name: string, link: string) =>
  locale === "en"
    ? { subject: `Confirm your email for ${brand.name}`, text: `Hello ${name},\n\nConfirm this address to receive your receipts and reminders (link valid 48 hours):\n${link}\n\nIf you did not request this, ignore this email.` }
    : { subject: `Confirmez votre e-mail pour ${brand.name}`, text: `Bonjour ${name},\n\nConfirmez cette adresse pour recevoir vos reçus et rappels (lien valable 48 heures) :\n${link}\n\nSi vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail.` };

/** Ajoute ou remplace l'e-mail du compte ; il reste « non vérifié » jusqu'au clic sur le lien. */
export async function setEmail(userId: string, raw: unknown) {
  await limitOrThrow(`set-email:${userId}`, 5, 60 * 60_000);
  const parsed = emailSchema.safeParse(raw);
  if (!parsed.success) throw new AuthError("validation", { email: parsed.error.issues[0]?.message ?? "invalid_email" });
  const email = parsed.data;
  let user;
  try {
    user = await db.user.update({ where: { id: userId }, data: { email, emailVerifiedAt: null } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new AuthError("email_taken");
    throw e;
  }
  const token = await issueToken(userId, "EMAIL_VERIFY", EMAIL_VERIFY_TTL_MS);
  const { delivered } = await sendEmail({ to: email, ...verifyEmailText(user.locale, user.displayName, `${env().APP_URL}/verify-email?token=${encodeURIComponent(token)}`) });
  await audit({ action: "account.email_set", actorId: userId, targetType: "user", targetId: userId });
  return { emailDelivered: delivered };
}

export async function removeEmail(userId: string) {
  await db.user.update({ where: { id: userId }, data: { email: null, emailVerifiedAt: null } });
  await audit({ action: "account.email_removed", actorId: userId, targetType: "user", targetId: userId });
}

export async function verifyEmail(raw: unknown) {
  const parsed = verifyEmailSchema.safeParse(raw);
  if (!parsed.success) throw new AuthError("token_invalid");
  const tokenHash = hashToken(parsed.data.token);
  const { count } = await db.authToken.updateMany({
    where: { tokenHash, purpose: "EMAIL_VERIFY", usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  if (count !== 1) throw new AuthError("token_invalid");
  const row = await db.authToken.findUniqueOrThrow({ where: { tokenHash } });
  if (!row.userId) throw new AuthError("token_invalid");
  await db.user.update({ where: { id: row.userId }, data: { emailVerifiedAt: new Date() } });
  await audit({ action: "auth.email_verified", actorId: row.userId, targetType: "user", targetId: row.userId });
  return { userId: row.userId };
}

export async function resendVerification(userId: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!user.email) throw new AuthError("validation", { email: "required" });
  if (user.emailVerifiedAt) return { alreadyVerified: true, emailDelivered: false };
  return { alreadyVerified: false, ...(await setEmail(userId, user.email)) };
}
