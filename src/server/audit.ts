import type { Prisma, PrismaClient } from "@prisma/client";
import { db } from "./db";

export type AuditAction = `${string}.${string}`;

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
