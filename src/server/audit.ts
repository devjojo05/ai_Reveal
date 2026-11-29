import type { Prisma, PrismaClient } from "@prisma/client";
import { db } from "./db";

/** Actions auditées, sous la forme « domaine.verbe » (ex. auth.login, billing.refund). */
export type AuditAction = `${string}.${string}`;

/**
 * Journal d'audit des opérations sensibles. Ne jamais y mettre de secret ni de
 * mot de passe. Passer `client` pour écrire dans la même transaction que l'opération.
 */
export async function audit(
  entry: {
    action: AuditAction;
    actorId?: string | null;
    targetType?: string;
    targetId?: string;
    metadata?: Prisma.InputJsonValue;
  },
  client: Prisma.TransactionClient | PrismaClient = db,
): Promise<void> {
  await client.auditLog.create({
    data: {
      action: entry.action,
      actorId: entry.actorId ?? null,
      targetType: entry.targetType,
      targetId: entry.targetId,
      metadata: entry.metadata,
    },
  });
}
