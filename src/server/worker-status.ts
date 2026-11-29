import { db } from "./db";

/**
 * Signal de vie du worker (tâches périodiques), écrit à chaque passage dans la
 * table des réglages sous une clé réservée. Affiché par /api/v1/health et
 * l'administration : un worker arrêté se voit immédiatement.
 */
const KEY = "system.worker_heartbeat";
/** Passé ce délai sans passage, le worker est considéré comme arrêté (il tourne toutes les 60 s). */
export const WORKER_STALE_MS = 3 * 60_000;

export type WorkerState = "ok" | "stale" | "never";

export async function recordWorkerHeartbeat(report: { durationMs: number; failures: string[] }) {
  const value = { at: new Date().toISOString(), durationMs: report.durationMs, failures: report.failures };
  await db.platformSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

export async function workerStatus(now = Date.now()): Promise<{ state: WorkerState; lastRunAt: Date | null; failures: string[] }> {
  const row = await db.platformSetting.findUnique({ where: { key: KEY } });
  const v = (row?.value ?? null) as { at?: string; failures?: string[] } | null;
  if (!v?.at) return { state: "never", lastRunAt: null, failures: [] };
  const at = new Date(v.at);
  return { state: now - at.getTime() > WORKER_STALE_MS ? "stale" : "ok", lastRunAt: at, failures: v.failures ?? [] };
}
