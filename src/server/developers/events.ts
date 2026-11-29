import { createHmac } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "../db";
import type { Tx } from "../billing/ledger";
import { decryptSecret } from "../crypto/secrets";
import { assertPublicUrl, guardedFetch } from "../ai/url-guard";

export const WEBHOOK_EVENTS = [
  "order.paid",
  "order.refunded",
  "subscription.renewed",
  "subscription.canceled",
  "product.approved",
  "product.rejected",
  "package.approved",
  "package.rejected",
  "package.held",
  "payout.paid",
] as const;
export type WebhookEventName = (typeof WEBHOOK_EVENTS)[number];

export async function emitEvent(client: Tx, userId: string, event: WebhookEventName, payload: Prisma.InputJsonValue) {
  const endpoints = await client.webhookEndpoint.findMany({ where: { userId, active: true, events: { has: event } } });
  for (const ep of endpoints) {
    await client.webhookDelivery.create({
      data: { endpointId: ep.id, event, payload: { event, createdAt: new Date().toISOString(), data: payload } },
    });
  }
  return endpoints.length;
}

export function signPayload(secret: string, timestamp: number, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

const BACKOFF_MIN = [1, 5, 30, 120, 720, 1440];

export async function deliverPendingWebhooks(limit = 50, fetchImpl: typeof fetch = guardedFetch): Promise<number> {
  const due = await db.webhookDelivery.findMany({
    where: { status: "PENDING", nextAttemptAt: { lte: new Date() } },
    include: { endpoint: true },
    take: limit,
    orderBy: { nextAttemptAt: "asc" },
  });
  for (const d of due) {
    const body = JSON.stringify(d.payload);
    const ts = Math.floor(Date.now() / 1000);
    let status: number | null = null;
    let error: string | null = null;
    try {
      await assertPublicUrl(d.endpoint.url);
      const sig = signPayload(decryptSecret(d.endpoint.secretEncrypted), ts, body);
      const res = await fetchImpl(d.endpoint.url, {
        method: "POST",
        headers: { "content-type": "application/json", "aim-signature": `t=${ts},v1=${sig}`, "aim-event": d.event },
        body,
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      });
      status = res.status;
      if (!res.ok) error = `HTTP ${res.status}`;
    } catch (e) {
      error = e instanceof Error ? e.message.slice(0, 300) : "erreur";
    }
    const attempts = d.attempts + 1;
    const delivered = !error;
    const giveUp = !delivered && attempts >= BACKOFF_MIN.length;
    await db.webhookDelivery.update({
      where: { id: d.id },
      data: {
        attempts,
        responseStatus: status,
        lastError: error,
        status: delivered ? "DELIVERED" : giveUp ? "FAILED" : "PENDING",
        nextAttemptAt: new Date(Date.now() + (BACKOFF_MIN[attempts - 1] ?? 1440) * 60_000),
      },
    });
  }
  return due.length;
}
