/** N'accepte que des chemins internes après connexion (empêche les redirections ouvertes). */
export function safeNext(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return fallback;
  try {
    // Un chemin qui se résout vers une autre origine est refusé.
    return new URL(next, "http://local.invalid").origin === "http://local.invalid" ? next : fallback;
  } catch {
    return fallback;
  }
}
