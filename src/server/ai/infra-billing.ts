import { db } from "../db";
import { accounts, post } from "../billing/ledger";

/**
 * Coûts d'infrastructure des fournisseurs partenaires : la plateforme paie le
 * fournisseur, puis impute le coût réel au créateur. Agrégé par jour UTC
 * (une écriture par créateur et par jour, idempotente), en USDC :
 * 1 micro-dollar = 1 unité USDC (6 décimales), donc sans arrondi.
 */
export async function billInfraCostsForDay(day: string): Promise<number> {
  const start = new Date(`${day}T00:00:00.000Z`);
  const end = new Date(start.getTime() + 86_400_000);
  if (end > new Date()) throw new Error("La journée n'est pas terminée.");

  const rows = await db.$queryRaw<{ creatorId: string; micros: bigint; runs: bigint }[]>`
    SELECT p."creatorId" AS "creatorId", SUM(u."costMicros")::bigint AS micros, COUNT(*)::bigint AS runs
    FROM "UsageEvent" u
    JOIN "ProductVersion" v ON v.id = u."versionId"
    JOIN "Connector" c ON c.id = v."connectorId"
    JOIN "Product" p ON p.id = u."productId"
    WHERE u.status = 'OK' AND u."costMicros" IS NOT NULL AND c.kind = 'PLATFORM_PROVIDER'
      AND u."createdAt" >= ${start} AND u."createdAt" < ${end}
    GROUP BY p."creatorId"`;

  let posted = 0;
  for (const r of rows) {
    const amount = r.micros;
    if (amount === 0n) continue;
    const done = await db.$transaction((tx) =>
      post(tx, {
        idempotencyKey: `infra:${r.creatorId}:${day}`,
        kind: "INFRA_COST",
        description: `Coût d'infrastructure IA du ${day} (${r.runs} exécutions)`,
        metadata: { micros: r.micros.toString(), runs: r.runs.toString() },
        lines: [
          { account: accounts.creatorPayable(r.creatorId, "USDC"), direction: "DEBIT", amount },
          { account: accounts.platformInfraRevenue("USDC"), direction: "CREDIT", amount },
        ],
      }),
    );
    if (done) posted++;
  }
  return posted;
}
