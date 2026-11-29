import { redirect } from "next/navigation";
import { db } from "../db";
import { requireUser } from "../auth/current";

export async function requireCreatorPage(path: string) {
  const user = await requireUser(path);
  const creator = await db.creatorProfile.findUnique({ where: { userId: user.id } });
  if (!creator) redirect("/studio");
  return { user, creator };
}
