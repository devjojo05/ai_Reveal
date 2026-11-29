import { NextResponse } from "next/server";
import { db } from "@/server/db";
import { smtpConfigured } from "@/server/env";
import { workerStatus } from "@/server/worker-status";

export const dynamic = "force-dynamic";

export async function GET() {
  let database = "ok";
  let worker = "unknown";
  try {
    await db.$queryRaw`SELECT 1`;
    worker = (await workerStatus()).state;
  } catch {
    database = "down";
  }
  const status = database === "ok" ? 200 : 503;
  return NextResponse.json(
    {
      status: status === 200 && worker === "ok" ? "ok" : "degraded",
      database,
      worker,
      email: smtpConfigured() ? "configured" : "configuration_required",
    },
    { status, headers: { "cache-control": "no-store" } },
  );
}
