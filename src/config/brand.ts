/**
 * Identité de la plateforme. Pour renommer le produit, changez
 * NEXT_PUBLIC_APP_NAME dans `.env` — aucun autre fichier à modifier.
 */
export const brand = {
  name: process.env.NEXT_PUBLIC_APP_NAME?.trim() || "ai_Reveal",
  /** Préfixe des boutiques créateurs : aimarket.com/@handle */
  storePrefix: "@",
} as const;
