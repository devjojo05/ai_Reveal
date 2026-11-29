/**
 * Données de démarrage.
 *
 *   npm run db:seed            → catégories + boutique et produits de DÉMONSTRATION
 *   npm run db:seed -- --remove → retire les données de démonstration
 *
 * Les produits de démonstration sont marqués `isDemo` et affichés avec un badge
 * « Données de démonstration ». Leurs réponses sont RÉELLES : ils utilisent un
 * modèle local via Ollama (http://localhost:11434). Sans Ollama, l'essai
 * affiche honnêtement « fournisseur injoignable ».
 *   Installation : https://ollama.com puis `ollama pull llama3.2`
 *
 * Aucune statistique n'est inventée : compteurs de ventes, d'utilisateurs et
 * avis restent à zéro.
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PublicKey } from "@solana/web3.js";

const db = new PrismaClient();
const OLLAMA_URL = process.env.DEMO_OLLAMA_URL || "http://localhost:11434/v1";
const OLLAMA_MODEL = process.env.DEMO_OLLAMA_MODEL || "llama3.2";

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

const PRODUCTS = [
  {
    slug: "demo-redacteur-seo",
    name: "Rédacteur SEO (démo)",
    tagline: "Transforme un sujet en plan d'article optimisé pour le référencement.",
    description: "Produit de démonstration. Donnez un sujet : l'IA propose un titre, un plan structuré (H2/H3), des mots-clés et une méta-description.\n\nLes réponses sont générées par un modèle local (Ollama).",
    type: "ASSISTANT" as const,
    category: "writing",
    features: ["Plan H2/H3", "Mots-clés", "Méta-description"],
    systemPrompt: "Tu es un rédacteur SEO francophone. Pour le sujet donné, réponds avec : un titre, un plan en H2/H3, 8 mots-clés et une méta-description de 155 caractères maximum.",
  },
  {
    slug: "demo-relecteur-code",
    name: "Relecteur de code (démo)",
    tagline: "Relit un extrait de code et signale bugs, failles et améliorations.",
    description: "Produit de démonstration. Collez du code : l'IA liste les problèmes par gravité et propose des corrections.\n\nLes réponses sont générées par un modèle local (Ollama).",
    type: "CODE" as const,
    category: "code",
    features: ["Bugs et failles", "Suggestions de refactorisation", "Tous langages"],
    systemPrompt: "Tu es un relecteur de code exigeant. Liste les problèmes par gravité (critique, important, mineur) avec la ligne concernée et une correction proposée. Sois concis.",
  },
  {
    slug: "demo-assistant-support",
    name: "Assistant support client (démo)",
    tagline: "Rédige des réponses clients claires, polies et actionnables.",
    description: "Produit de démonstration. Décrivez la demande du client : l'IA propose une réponse prête à envoyer.\n\nLes réponses sont générées par un modèle local (Ollama).",
    type: "CHATBOT" as const,
    category: "support",
    features: ["Ton professionnel", "Réponse structurée", "Multilingue"],
    systemPrompt: "Tu es un agent de support client. Rédige une réponse courte, empathique et actionnable, dans la langue du message reçu.",
  },
];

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

  const wallet = process.env.DEMO_CREATOR_WALLET;
  const validWallet = wallet && PublicKey.isOnCurve(new PublicKey(wallet).toBytes()) ? wallet : null;

  const user = await db.user.upsert({
    where: { email: "demo-creator@aimarket.invalid" },
    create: { email: "demo-creator@aimarket.invalid", displayName: "Atelier Démo", emailVerifiedAt: new Date(), roles: { create: [{ role: "USER" }, { role: "CREATOR" }] } },
    update: {},
  });
  const creator = await db.creatorProfile.upsert({
    where: { userId: user.id },
    create: {
      userId: user.id, handle: "atelier-demo", displayName: "Atelier Démo", isDemo: true, accentColor: "#8b6cff",
      bio: "Boutique de démonstration fournie avec la plateforme. Ses IA tournent sur un modèle local (Ollama) : les réponses sont réelles, les produits sont fictifs.",
      payoutWallet: validWallet,
    },
    update: { payoutWallet: validWallet ?? undefined },
  });
  const connector = (await db.connector.findFirst({ where: { creatorId: creator.id, name: "Ollama local" } }))
    ?? (await db.connector.create({ data: { creatorId: creator.id, name: "Ollama local", kind: "OPENAI_COMPATIBLE", baseUrl: OLLAMA_URL, model: OLLAMA_MODEL, timeoutMs: 120_000 } }));

  for (const p of PRODUCTS) {
    const category = await db.category.findUnique({ where: { slug: p.category } });
    const product = await db.product.upsert({
      where: { slug: p.slug },
      create: {
        slug: p.slug, creatorId: creator.id, categoryId: category?.id, type: p.type, status: "PUBLISHED", publishedAt: new Date(),
        name: p.name, tagline: p.tagline, description: p.description, features: p.features, isDemo: true, demoEnabled: true, apiEnabled: true,
        tags: ["demo"],
      },
      update: {},
    });
    if (!product.activeVersionId) {
      const v = await db.productVersion.create({ data: { productId: product.id, version: "1.0", connectorId: connector.id, status: "ACTIVE", config: { systemPrompt: p.systemPrompt, maxTokens: 800 } } });
      await db.product.update({ where: { id: product.id }, data: { activeVersionId: v.id } });
    }
    // Paiements uniquement en crypto : les offres payantes sont en USDC et exigent
    // un wallet de réception (DEMO_CREATOR_WALLET), sinon seule l'offre gratuite est créée.
    // Anciennes offres de démonstration en EUR (version précédente) : retirées si jamais vendues.
    await db.plan.deleteMany({ where: { productId: product.id, currency: { notIn: ["USDC", "SOL"] }, orders: { none: {} }, subscriptions: { none: {} }, entitlements: { none: {} } } });
    await db.plan.updateMany({ where: { productId: product.id, kind: "FREE", currency: { notIn: ["USDC", "SOL"] } }, data: { currency: "USDC" } });
    const existing = await db.plan.findMany({ where: { productId: product.id }, select: { kind: true } });
    const has = (k: string) => existing.some((e) => e.kind === k);
    const plans = [
      { productId: product.id, name: "Découverte", kind: "FREE" as const, currency: "USDC", priceAmount: 0n, requestQuota: 20, sortOrder: 0 },
      ...(validWallet
        ? [
            { productId: product.id, name: "Pro", kind: "SUBSCRIPTION" as const, currency: "USDC", priceAmount: 9_900_000n, interval: "MONTH" as const, trialDays: 7, requestQuota: 1000, apiAccess: true, sortOrder: 1, features: ["Support prioritaire du créateur"] },
            { productId: product.id, name: "Crédits", kind: "USAGE" as const, currency: "USDC", priceAmount: 20_000n, unitName: "requête", minQuantity: 250, sortOrder: 2 },
            { productId: product.id, name: "Licence SOL", kind: "ONE_TIME" as const, currency: "SOL", priceAmount: 50_000_000n, requestQuota: 500, sortOrder: 3 },
          ]
        : []),
    ].filter((p) => !has(p.kind));
    if (plans.length) await db.plan.createMany({ data: plans });
  }
  console.log(`✔ Boutique /@atelier-demo et ${PRODUCTS.length} produits de démonstration (modèle ${OLLAMA_MODEL} via ${OLLAMA_URL})`);
  if (!validWallet) console.log("  (DEMO_CREATOR_WALLET non défini : seule l'offre gratuite est créée ; renseignez votre adresse Devnet pour les offres payantes en USDC/SOL)");
}

(process.argv.includes("--remove") ? remove() : seed())
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
