import { createHash, randomBytes } from "node:crypto";

/** Jeton aléatoire opaque (256 bits, base64url). */
export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** Seul ce hash est stocké en base : une fuite de la base ne donne pas les jetons. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
