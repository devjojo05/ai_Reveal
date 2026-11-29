import { db } from "../db";
import { balancesFor } from "../billing/ledger";

export interface Range {
  from: Date;
  to: Date;
}

const dayKey = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Statistiques réelles d'un créateur, calculées depuis les commandes et le
 * registre comptable (aucune donnée inventée). Montants par devise.
 */
export async function creatorAnalytics(creatorId: string, range: Range) {
  const [orders, refunds, ledgerRows, activeSubs, viewers, usage, infra, products, balances, payouts] = await Promise.all([
    db.order.findMany({
      where: { creatorId, status: { in: ["PAID", "REFUNDED"] }, paidAt: { gte: range.from, lt: range.to }, total: { gt: 0n } },
      select: { id: true, total: true, currency: true, paidAt: true, buyerId: true, productId: true, paymentFee: true, networkFee: true, kind: true, isRenewal: true },
    }),
    db.order.findMany({ where: { creatorId, status: "REFUNDED", refundedAt: { gte: range.from, lt: range.to } }, select: { total: true, currency: true } }),
    db.$queryRaw<{ currency: string; net: bigint }[]>`
      SELECT e.currency, COALESCE(SUM(e.amount), 0)::bigint AS net
      FROM "LedgerEntry" e
      JOIN "LedgerAccount" a ON a.id = e."accountId"
      JOIN "LedgerTransaction" t ON t.id = e."transactionId"
      WHERE a."ownerType" = 'creator' AND a."ownerId" = ${creatorId} AND a.type = 'LIABILITY'
        AND t.kind = 'SALE' AND e.direction = 'CREDIT' AND t."createdAt" >= ${range.from} AND t."createdAt" < ${range.to}
      GROUP BY e.currency`,
    db.subscription.findMany({
      where: { product: { creatorId }, status: "ACTIVE", currentPeriodEnd: { gt: new Date() } },
      select: { plan: { select: { priceAmount: true, currency: true, interval: true } } },
    }),
    db.viewHistory.findMany({ where: { product: { creatorId }, viewedAt: { gte: range.from, lt: range.to } }, select: { userId: true }, distinct: ["userId"] }),
    db.usageEvent.groupBy({ by: ["status"], where: { product: { creatorId }, createdAt: { gte: range.from, lt: range.to } }, _count: true, _sum: { units: true } }),
    db.$queryRaw<{ cents: bigint }[]>`
      SELECT COALESCE(SUM(e.amount), 0)::bigint AS cents
      FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a.id = e."accountId" JOIN "LedgerTransaction" t ON t.id = e."transactionId"
      WHERE a."ownerType" = 'creator' AND a."ownerId" = ${creatorId} AND t.kind = 'INFRA_COST' AND e.direction = 'DEBIT'
        AND t."createdAt" >= ${range.from} AND t."createdAt" < ${range.to}`,
    db.product.findMany({
      where: { creatorId },
      select: { id: true, name: true, slug: true, status: true, salesCount: true, usersCount: true, viewCount: true, ratingSum: true, ratingCount: true },
      orderBy: { salesCount: "desc" },
    }),
    balancesFor("creator", creatorId),
    db.payoutRequest.findMany({ where: { creatorId }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);

  const byCurrency = new Map<string, { gross: bigint; fees: bigint; net: bigint; refunds: bigint; sales: number }>();
  const get = (c: string) => {
    if (!byCurrency.has(c)) byCurrency.set(c, { gross: 0n, fees: 0n, net: 0n, refunds: 0n, sales: 0 });
    return byCurrency.get(c)!;
  };
  for (const o of orders) {
    const r = get(o.currency);
    r.gross += o.total;
    r.fees += o.paymentFee + o.networkFee;
    r.sales += 1;
  }
  for (const l of ledgerRows) get(l.currency).net = l.net;
  for (const r of refunds) get(r.currency).refunds += r.total;

  const revenue = [...byCurrency.entries()].map(([currency, r]) => ({
    currency,
    gross: r.gross,
    net: r.net,
    fees: r.fees,
    commissions: r.gross - r.fees - r.net,
    refunds: r.refunds,
    sales: r.sales,
  }));

  const mrr = new Map<string, bigint>();
  for (const s of activeSubs) {
    const monthly = s.plan.interval === "YEAR" ? s.plan.priceAmount / 12n : s.plan.priceAmount;
    mrr.set(s.plan.currency, (mrr.get(s.plan.currency) ?? 0n) + monthly);
  }

  // Série quotidienne du chiffre d'affaires (devise principale).
  const mainCurrency = revenue.sort((a, b) => b.sales - a.sales)[0]?.currency ?? null;
  const series: { date: string; gross: bigint; sales: number }[] = [];
  for (let d = new Date(Date.UTC(range.from.getUTCFullYear(), range.from.getUTCMonth(), range.from.getUTCDate())); d < range.to; d = new Date(d.getTime() + 86_400_000)) {
    series.push({ date: dayKey(d), gross: 0n, sales: 0 });
  }
  const index = new Map(series.map((s, i) => [s.date, i]));
  for (const o of orders) {
    if (o.currency !== mainCurrency || !o.paidAt) continue;
    const i = index.get(dayKey(o.paidAt));
    if (i != null) {
      series[i]!.gross += o.total;
      series[i]!.sales += 1;
    }
  }

  const buyers = new Set(orders.map((o) => o.buyerId));
  const firstOrders = await db.order.groupBy({ by: ["buyerId"], where: { creatorId, status: "PAID", buyerId: { in: [...buyers] } }, _min: { paidAt: true } });
  const newCustomers = firstOrders.filter((f) => f._min.paidAt && f._min.paidAt >= range.from).length;

  return {
    revenue,
    mainCurrency,
    series,
    salesCount: orders.length,
    newCustomers,
    activeSubscribers: activeSubs.length,
    mrr: [...mrr.entries()].map(([currency, amount]) => ({ currency, mrr: amount, arr: amount * 12n })),
    uniqueViewers: viewers.length,
    conversionRate: viewers.length ? buyers.size / viewers.length : null,
    usage: Object.fromEntries(usage.map((u) => [u.status, { count: u._count, units: u._sum.units ?? 0 }])),
    infraCostUsdc: infra[0]?.cents ?? 0n,
    products: products.map((p) => ({ ...p, rating: p.ratingCount ? p.ratingSum / p.ratingCount : null })),
    balances,
    payouts,
  };
}

/** Clients d'un créateur (gestion clients) : acheteurs, dépenses, dernière commande. */
export async function creatorCustomers(creatorId: string) {
  const rows = await db.order.groupBy({
    by: ["buyerId", "currency"],
    where: { creatorId, status: "PAID" },
    _sum: { total: true },
    _count: true,
    _max: { paidAt: true },
    orderBy: { _max: { paidAt: "desc" } },
    take: 200,
  });
  const users = await db.user.findMany({ where: { id: { in: rows.map((r) => r.buyerId) } }, select: { id: true, displayName: true, email: true } });
  const byId = new Map(users.map((u) => [u.id, u]));
  return rows.map((r) => ({
    user: byId.get(r.buyerId) ?? null,
    currency: r.currency,
    spent: r._sum.total ?? 0n,
    orders: r._count,
    lastOrderAt: r._max.paidAt,
  }));
}
