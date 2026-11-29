import { NextResponse } from "next/server";
import { platformSigningKey } from "@/server/packages/common";

export function GET() {
  const k = platformSigningKey();
  return NextResponse.json({ data: k ? { publicKey: k.publicKey, algorithm: "ed25519" } : null, configured: Boolean(k) });
}
