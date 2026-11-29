export function safeNext(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return fallback;
  try {
    return new URL(next, "http://local.invalid").origin === "http://local.invalid" ? next : fallback;
  } catch {
    return fallback;
  }
}
