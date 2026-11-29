import { cache } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { hasPermission, type Permission } from "@/lib/rbac";
import { isProduction } from "../env";
import { SESSION_COOKIE, validateSession, type SessionInfo, type SessionUser } from "./sessions";

/** Session de la requête en cours (mise en cache le temps de la requête). */
export const getCurrentSession = cache(async (): Promise<{ user: SessionUser; session: SessionInfo } | null> => {
  const store = await cookies();
  return validateSession(store.get(SESSION_COOKIE)?.value);
});

/** Utilisateur connecté pour la requête en cours. */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => (await getCurrentSession())?.user ?? null);

export async function setSessionCookie(token: string, expiresAt: Date) {
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isProduction(),
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function readSessionCookie(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

export async function clearSessionCookie() {
  // Mêmes attributs qu'à la création (obligatoire pour un cookie __Host-).
  (await cookies()).set(SESSION_COOKIE, "", { httpOnly: true, secure: isProduction(), sameSite: "lax", path: "/", expires: new Date(0) });
}

/** Pages protégées : redirige vers la connexion si personne n'est connecté. */
export async function requireUser(nextPath: string): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  return user;
}

/** Pages réservées : 404 pour ne pas révéler leur existence aux non-autorisés. */
export async function requirePermission(permission: Permission, nextPath: string): Promise<SessionUser> {
  const user = await requireUser(nextPath);
  if (!hasPermission(user.roles, permission)) notFound();
  return user;
}
