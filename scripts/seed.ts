import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const CATEGORIES = [
  ["writing", "Rédaction", "Writing"],
  ["code", "Programmation", "Coding"],
  ["business", "Business et productivité", "Business & productivity"],
  ["marketing", "Marketing", "Marketing"],
  ["education", "Éducation", "Education"],
  ["image-video", "Image et vidéo", "Image & video"],
  ["audio-voice", "Audio et voix", "Audio & voice"],
  ["agents", "Agents et automatisation", "Agents & automation"],
  ["data", "Données et analyse", "Data & analytics"],
  ["support", "Support client", "Customer support"],
] as const;

async function remove() {
  const demoCreators = await db.creatorProfile.findMany({ where: { isDemo: true } });
  for (const c of demoCreators) {
    const paid = await db.order.count({ where: { creatorId: c.id, status: "PAID", total: { gt: 0n } } });
    if (paid > 0) {
      console.log(`@${c.handle} a des ventes réelles : produits dépubliés au lieu d'être supprimés.`);
      await db.product.updateMany({ where: { creatorId: c.id }, data: { status: "UNPUBLISHED" } });
      continue;
    }
    await db.order.deleteMany({ where: { creatorId: c.id } });
    await db.user.delete({ where: { id: c.userId } });
    console.log(`Boutique de démonstration @${c.handle} supprimée.`);
  }
}

async function seed() {
  for (const [i, [slug, nameFr, nameEn]] of CATEGORIES.entries()) {
    await db.category.upsert({ where: { slug }, create: { slug, nameFr, nameEn, sortOrder: i * 10 }, update: {} });
  }
  console.log(`✔ ${CATEGORIES.length} catégories`);
}

(process.argv.includes("--remove") ? remove() : seed())
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
