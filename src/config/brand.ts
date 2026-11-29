export const brand = {
  name: process.env.NEXT_PUBLIC_APP_NAME?.trim() || "ai_Reveal",
  storePrefix: "@",
} as const;
