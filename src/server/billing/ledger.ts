import { randomUUID } from "node:crypto";
import { Prisma, type LedgerAccountType, type LedgerTxKind, type PrismaClient } from "@prisma/client";
import { db } from "../db";

/**
 * Registre comptable en partie double.
 *
 * Règles garanties ici (et testées) :
 *  - chaque transaction est équilibrée : Σ débits = Σ crédits, par devise ;
 *  - une clé d'idempotence = une seule écriture : rejouer une opération
 *    (webhook reçu deux fois, double clic…) ne crédite jamais deux fois ;
 *  - les soldes des comptes sont mis à jour dans la même transaction SQL.
 */

export type Tx = Prisma.TransactionClient | PrismaClient;

export interface PostingLine {
  account: AccountRef;
  direction: "DEBIT" | "CREDIT";
  amount: bigint;
}

export interface AccountRef {
  code: string;
  type: LedgerAccountType;
  currency: string;
  ownerType?: string;
  ownerId?: string;
}

/* ─── Plan comptable ─────────────────────────────────────────────── */

export const accounts = {
  /** Fonds reçus on-chain (trésorerie), ou gratuits.*/
  clearing: (provider: string, currency: string): AccountRef => ({
    code: `clearing:${provider.toLowerCase()}:${currency}`, type: "ASSET", currency,
  }),
  /** Ce que la plateforme doit au créateur. */
  creatorPayable: (creatorId: string, currency: string): AccountRef => ({
    code: `creator:${creatorId}:payable:${currency}`, type: "LIABILITY", currency, ownerType: "creator", ownerId: creatorId,
  }),
  /** Ce que la plateforme doit à un affilié. */
  affiliatePayable: (userId: string, currency: string): AccountRef => ({
    code: `affiliate:${userId}:payable:${currency}`, type: "LIABILITY", currency, ownerType: "user", ownerId: userId,
  }),
  platformCommission: (currency: string): AccountRef => ({
    code: `platform:commission:${currency}`, type: "REVENUE", currency,
  }),
  platformInfraRevenue: (currency: string): AccountRef => ({
    code: `platform:infra:${currency}`, type: "REVENUE", currency,
  }),
  /** Frais de paiement et de réseau refacturés au créateur (produit qui compense la charge). */
  feeRecovery: (currency: string): AccountRef => ({
    code: `platform:fee_recovery:${currency}`, type: "REVENUE", currency,
  }),
  paymentFees: (currency: string): AccountRef => ({
    code: `expense:payment_fees:${currency}`, type: "EXPENSE", currency,
  }),
  /** Sortie de trésorerie (versement effectué hors plateforme : virement, transaction on-chain). */
  payoutsSent: (method: string, currency: string): AccountRef => ({
    code: `cash:payouts:${method.toLowerCase()}:${currency}`, type: "ASSET", currency,
  }),
};

const debitNormal = (t: LedgerAccountType) => t === "ASSET" || t === "EXPENSE";

export class LedgerImbalanceError extends Error {}

export function assertBalanced(lines: PostingLine[]): void {
  const totals = new Map<string, bigint>();
  for (const l of lines) {
    if (l.amount < 0n) throw new LedgerImbalanceError(`Montant négatif sur ${l.account.code}`);
    const sign = l.direction === "DEBIT" ? 1n : -1n;
    totals.set(l.account.currency, (totals.get(l.account.currency) ?? 0n) + sign * l.amount);
  }
  for (const [currency, total] of totals) {
    if (total !== 0n) throw new LedgerImbalanceError(`Écriture déséquilibrée en ${currency} (écart ${total})`);
  }
}

/**
 * Passe une écriture. À appeler dans une transaction Prisma (`tx`) pour être
 * atomique avec le fait métier. Renvoie `false` si la clé existe déjà
 * (écriture déjà passée : rien n'est refait).
 */
export async function post(
  tx: Tx,
  input: { idempotencyKey: string; kind: LedgerTxKind; orderId?: string; description: string; metadata?: Prisma.InputJsonValue; lines: PostingLine[] },
): Promise<boolean> {
  const lines = input.lines.filter((l) => l.amount !== 0n);
  assertBalanced(lines);
  const existing = await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (existing) return false;

  const created = await tx.ledgerTransaction.create({
    data: {
      idempotencyKey: input.idempotencyKey,
      kind: input.kind,
      orderId: input.orderId,
      description: input.description,
      metadata: input.metadata,
    },
  });
  for (const line of lines) {
    const a = line.account;
    const increases = (line.direction === "DEBIT") === debitNormal(a.type);
    const delta = increases ? line.amount : -line.amount;
    // Création du compte et mise à jour du solde en UNE instruction atomique :
    // deux ventes simultanées ne peuvent ni dupliquer le compte ni perdre une mise à jour.
    const [acc] = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO "LedgerAccount" ("id", "code", "type", "currency", "ownerType", "ownerId", "balance", "createdAt")
      VALUES (${randomUUID()}, ${a.code}, ${a.type}::"LedgerAccountType", ${a.currency}, ${a.ownerType ?? null}, ${a.ownerId ?? null}, ${delta}, now())
      ON CONFLICT ("code") DO UPDATE SET "balance" = "LedgerAccount"."balance" + ${delta}
      RETURNING "id"`;
    await tx.ledgerEntry.create({
      data: { transactionId: created.id, accountId: acc!.id, direction: line.direction, amount: line.amount, currency: a.currency },
    });
  }
  return true;
}

/** Contre-passe une écriture (remboursement) : mêmes lignes, sens inversés. */
export async function reverse(tx: Tx, originalKey: string, newKey: string, kind: LedgerTxKind, description: string) {
  const original = await tx.ledgerTransaction.findUnique({
    where: { idempotencyKey: originalKey },
    include: { entries: { include: { account: true } } },
  });
  if (!original) return false;
  return post(tx, {
    idempotencyKey: newKey,
    kind,
    orderId: original.orderId ?? undefined,
    description,
    metadata: { reverses: originalKey },
    lines: original.entries.map((e) => ({
      account: {
        code: e.account.code,
        type: e.account.type,
        currency: e.account.currency,
        ownerType: e.account.ownerType ?? undefined,
        ownerId: e.account.ownerId ?? undefined,
      },
      direction: e.direction === "DEBIT" ? "CREDIT" : "DEBIT",
      amount: e.amount,
    })),
  });
}

export async function balancesFor(ownerType: string, ownerId: string, client: Tx = db) {
  const rows = await client.ledgerAccount.findMany({ where: { ownerType, ownerId }, orderBy: { currency: "asc" } });
  return rows.map((r) => ({ code: r.code, currency: r.currency, balance: r.balance }));
}

/** Contrôle global : la somme signée de toutes les écritures est nulle pour chaque devise. */
export async function trialBalance(client: Tx = db) {
  const rows = await client.$queryRaw<{ currency: string; debits: bigint; credits: bigint }[]>`
    SELECT currency,
           COALESCE(SUM(amount) FILTER (WHERE direction = 'DEBIT'), 0)::bigint  AS debits,
           COALESCE(SUM(amount) FILTER (WHERE direction = 'CREDIT'), 0)::bigint AS credits
    FROM "LedgerEntry" GROUP BY currency ORDER BY currency`;
  return rows.map((r) => ({ ...r, balanced: r.debits === r.credits }));
}
