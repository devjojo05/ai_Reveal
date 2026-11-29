import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { StoreView } from "@/components/market/store-view";

export async function generateMetadata({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  const c = await db.creatorProfile.findUnique({ where: { handle: decodeURIComponent(handle).toLowerCase() }, select: { displayName: true, bio: true } });
  return c ? { title: c.displayName, description: c.bio?.slice(0, 160) } : {};
}

/** Boutique publique : /@handle (réécrit vers /store/handle). */
export default async function StorePage({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  const creator = await db.creatorProfile.findUnique({ where: { handle: decodeURIComponent(handle).toLowerCase() }, include: { user: { select: { status: true } } } });
  if (!creator || creator.user.status !== "ACTIVE") notFound();
  return <StoreView creatorId={creator.id} />;
}
