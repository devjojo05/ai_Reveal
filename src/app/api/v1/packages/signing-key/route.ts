import { NextResponse } from "next/server";
import { platformSigningKey } from "@/server/packages/common";

/** GET /api/v1/packages/signing-key — clé publique de signature des paquets et licences (information ; l'app embarque la sienne). */
export function GET() {
  const k = platformSigningKey();
  return NextResponse.json({ data: k ? { publicKey: k.publicKey, algorithm: "ed25519" } : null, configured: Boolean(k) });
}
