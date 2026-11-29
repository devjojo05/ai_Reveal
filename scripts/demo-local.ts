/**
 * Démonstration d'une IA locale réelle (développement uniquement) :
 *
 *   npx tsx scripts/demo-local.ts create <chemin-du-modèle.gguf> <dossier-projet>
 *       crée un compte créateur de démonstration (wallet généré), une clé API pour la CLI,
 *       et un projet aimarket.json qui référence le modèle ; affiche la commande de publication.
 *   npx tsx scripts/demo-local.ts approve <dossier-projet>
 *       marque le produit comme démonstration ; valide et publie seulement ce que la vérification
 *       automatique a laissé en attente (vérification désactivée, ou contrôle impossible sur ce PC).
 *
 * Les données créées sont marquées « démonstration » (isDemo) : jamais présentées comme réelles.
 */
import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { db } from "@/server/db";
import { createApiKey } from "@/server/developers/api-keys";
import { approvePackage } from "@/server/packages/review";
import { moderateProduct } from "@/server/admin/admin";

const [mode, a1, a2] = process.argv.slice(2);

async function main() {
if (process.env.NODE_ENV === "production") throw new Error("Script de démonstration : jamais en production.");

if (mode === "create") {
  const modelPath = path.resolve(a1!);
  const dir = path.resolve(a2!);
  // Compte de démonstration sans wallet : personne ne pourrait recevoir de paiement, donc offre gratuite uniquement.
  const user = await db.user.create({ data: { displayName: "Atelier local (démo)", roles: { create: [{ role: "USER" }, { role: "CREATOR" }, { role: "DEVELOPER" }] } } });
  await db.creatorProfile.create({ data: { userId: user.id, handle: `atelier-local-${Date.now().toString(36)}`.slice(0, 30), displayName: "Atelier local (démo)", payoutWallet: null, isDemo: true } });
  const { key } = await createApiKey(user.id, { name: "Démo CLI", scopes: ["run", "studio", "library"] });
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "README.md"), "Assistant généraliste compact (Qwen2.5 0,5B Instruct, quantifié Q4_K_M), exécuté entièrement sur votre PC : aucune donnée ne quitte votre machine. Idéal pour tester l'app ; pour des réponses plus riches, préférez un modèle plus grand.\n", "utf8");
  await writeFile(path.join(dir, "prompt.md"), "Tu es un assistant utile et concis. Réponds en français, sauf si l'utilisateur écrit dans une autre langue.\n", "utf8");
  await writeFile(path.join(dir, "aimarket.json"), `${JSON.stringify({
    name: "Qwen 0,5B — assistant local",
    tagline: "Un petit assistant qui tourne sur votre PC, hors ligne",
    description: "file:README.md",
    type: "ASSISTANT",
    features: ["Exécution 100 % locale", "Fonctionne hors ligne", "Moins de 500 Mo"],
    local: { runtime: "llama.cpp", model: modelPath, config: { contextSize: 4096, systemPrompt: "file:prompt.md", temperature: 0.7, minVramGb: 1 } },
    version: "1.0.0",
    plans: [{ name: "Gratuit", kind: "FREE" }],
  }, null, 2)}\n`, "utf8");
  await db.$disconnect();
  console.log(`AIMARKET_API_KEY=${key}`);
} else if (mode === "approve") {
  const dir = path.resolve(a1!);
  const state = JSON.parse(await readFile(path.join(dir, ".aimarket", "state.json"), "utf8")) as { productId: string };
  const pkg = await db.modelPackage.findFirstOrThrow({ where: { productId: state.productId }, orderBy: { createdAt: "desc" } });
  let admin = await db.user.findFirst({ where: { displayName: "Équipe (démo)" } });
  admin ??= await db.user.create({ data: { displayName: "Équipe (démo)", roles: { create: [{ role: "USER" }, { role: "ADMIN" }] } } });
  if (pkg.status === "IN_REVIEW") await approvePackage(admin.id, pkg.id, "Démonstration");
  const product = await db.product.findUniqueOrThrow({ where: { id: state.productId } });
  await db.product.update({ where: { id: product.id }, data: { isDemo: true } });
  if (product.status === "PENDING_REVIEW") await moderateProduct(admin.id, product.id, "approve");
  const after = await db.product.findUniqueOrThrow({ where: { id: product.id } });
  console.log(`paquet ${pkg.id} : ${(await db.modelPackage.findUniqueOrThrow({ where: { id: pkg.id } })).status} · produit ${after.slug} : ${after.status}`);
  await db.$disconnect();
} else {
  console.log("Usage : demo-local.ts create <modèle.gguf> <dossier> | approve <dossier>");
}
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
