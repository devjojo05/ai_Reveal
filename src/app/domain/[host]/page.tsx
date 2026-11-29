import { notFound, redirect } from "next/navigation";
import { db } from "@/server/db";
import { env } from "@/server/env";

/**
 * Domaine personnalisé d'un créateur (vérifié par DNS) : le catalogue est désormais dans
 * l'application de bureau, le domaine renvoie vers la page de téléchargement.
 */
export default async function CustomDomainStore({ params }: { params: Promise<{ host: string }> }) {
  const { host } = await params;
  const creator = await db.creatorProfile.findUnique({ where: { customDomain: decodeURIComponent(host).toLowerCase() } });
  if (!creator || !creator.customDomainVerifiedAt) notFound();
  redirect(`${env().APP_URL}/download`);
}
