import { redirect } from "next/navigation";
import { db } from "../db";
import { requireUser } from "../auth/current";

/** Pages du Studio : exige un compte créateur, sinon renvoie vers l'ouverture de boutique. */
export async function requireCreatorPage(path: string) {
  const user = await requireUser(path);
  const creator = await db.creatorProfile.findUnique({ where: { userId: user.id } });
  if (!creator) redirect("/studio");
  return { user, creator };
}
