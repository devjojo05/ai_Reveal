/**
 * Worker des tâches périodiques. À lancer en parallèle de l'application :
 *
 *   npm run worker            (boucle toutes les 60 s)
 *   npm run worker -- --once  (un seul passage, ex. tâche cron)
 *
 * Un verrou PostgreSQL (advisory lock) garantit qu'un seul worker travaille à
 * la fois, même si plusieurs instances sont démarrées. La file est stockée en
 * base (pas de Redis requis) ; chaque tâche est idempotente.
 */
import "dotenv/config";
import { db } from "@/server/db";
import { expireStaleOrders } from "@/server/billing/orders";
import { expireSubscriptions, sendRenewalReminders } from "@/server/billing/subscriptions";
import { releaseCommissions } from "@/server/affiliate/affiliate";
import { deliverPendingWebhooks } from "@/server/developers/events";
import { reconcilePendingSolanaOrders } from "@/server/payments/solana";
import { billInfraCostsForDay } from "@/server/ai/infra-billing";
import { purgeExpiredRateLimits } from "@/server/rate-limit";
import { purgeDeviceRequests } from "@/server/developers/device";
import { recordWorkerHeartbeat } from "@/server/worker-status";
import { runPendingPackageChecks } from "@/server/packages/checks";
import { runPendingProductReviews } from "@/server/review/product-review";
import { purgeOrphanPackageFiles } from "@/server/packages/packages";
import { dailyBackup } from "@/server/backup";

const LOCK_ID = 7_243_118;
const once = process.argv.includes("--once");

const failures: string[] = [];

async function task(name: string, fn: () => Promise<number | void>) {
  const started = Date.now();
  try {
    const n = await fn();
    if (n) console.log(`[worker] ${name} : ${n} (${Date.now() - started} ms)`);
  } catch (e) {
    failures.push(name);
    console.error(`[worker] ${name} a échoué :`, e instanceof Error ? e.message : e);
  }
}

async function tick() {
  const [lock] = await db.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_lock(${LOCK_ID}) AS ok`;
  if (!lock?.ok) return console.log("[worker] un autre worker est actif, passage ignoré");
  const started = Date.now();
  failures.length = 0;
  try {
    await task("commandes expirées", expireStaleOrders);
    await task("abonnements échus", () => expireSubscriptions());
    await task("paiements Solana rattrapés", () => reconcilePendingSolanaOrders());
    await task("webhooks livrés", () => deliverPendingWebhooks());
    await task("commissions libérées", () => releaseCommissions());
    await task("coûts d'infrastructure", async () => {
      // Les 3 derniers jours terminés : idempotent, rattrape un worker arrêté.
      let n = 0;
      for (let d = 1; d <= 3; d++) n += await billInfraCostsForDay(new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10));
      return n;
    });
    await task("rappels de renouvellement", () => sendRenewalReminders());
    await task("compteurs de débit purgés", purgeExpiredRateLimits);
    await task("demandes de connexion CLI purgées", purgeDeviceRequests);
    await task("contrôles de paquets d'IA locales", runPendingPackageChecks);
    await task("vérifications automatiques de fiches", runPendingProductReviews);
    await task("fichiers de paquets orphelins supprimés", purgeOrphanPackageFiles);
    await task("sauvegarde quotidienne de la base", dailyBackup);
    await task("signal de vie", () => recordWorkerHeartbeat({ durationMs: Date.now() - started, failures: [...failures] }));
  } finally {
    await db.$queryRaw`SELECT pg_advisory_unlock(${LOCK_ID})`;
  }
}

async function main() {
  console.log(`[worker] démarré${once ? " (passage unique)" : ""}`);
  do {
    await tick();
    if (!once) await new Promise((r) => setTimeout(r, 60_000));
  } while (!once);
  await db.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
