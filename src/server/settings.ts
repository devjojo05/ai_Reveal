import { z } from "zod";
import { db } from "./db";
import { audit } from "./audit";
import { AI_REVIEW_MODELS } from "./review/models";

/**
 * Réglages de la plateforme modifiables depuis l'administration.
 * Chaque réglage a un schéma de validation et une valeur par défaut.
 */
export const SETTINGS = {
  "commission.standard_bps": {
    schema: z.number().int().min(0).max(5000),
    default: 1000,
  },
  "signup.enabled": {
    schema: z.boolean(),
    default: true,
  },
  /** Commission d'affiliation de la plateforme (bps du montant brut, prise sur la commission). */
  "affiliate.platform_bps": {
    schema: z.number().int().min(0).max(5000),
    default: 200,
  },
  /** Délai avant qu'une commission d'affiliation devienne disponible (fenêtre de remboursement). */
  "affiliate.hold_days": {
    schema: z.number().int().min(0).max(180),
    default: 30,
  },
  /** Exécutions de démonstration gratuites par utilisateur, par produit et par jour. */
  "playground.daily_runs": {
    schema: z.number().int().min(0).max(100),
    default: 5,
  },
  /** Les nouvelles publications passent par la validation d'un administrateur. */
  "products.require_review": {
    schema: z.boolean(),
    default: true,
  },
  /** Montant minimal d'une demande de retrait, en unités de la devise (ex. 10 = 10 USDC). */
  "payouts.minimum": {
    schema: z.number().int().min(0).max(100000),
    default: 10,
  },
  /** Stockage maximal des fichiers de modèles hébergés par la plateforme, par créateur (Go). */
  "storage.creator_quota_gb": {
    schema: z.number().int().min(1).max(100_000),
    default: 200,
  },
  /**
   * Vérification automatique des publications : un paquet (ou une fiche) qui passe tous les contrôles
   * est publié sans attendre un administrateur (badge orange, vert après une vérification manuelle).
   * Désactivée : chaque publication attend la validation d'un administrateur.
   */
  "review.auto": {
    schema: z.boolean(),
    default: true,
  },
  /** Taille maximale (Go) d'un modèle chargé et testé pour de vrai par le serveur ; au-delà : en attente d'un administrateur. */
  "review.max_load_gb": {
    schema: z.number().int().min(1).max(512),
    default: 16,
  },
  /** Relecture des fiches par Claude : off, auto (si ANTHROPIC_API_KEY est configurée) ou required (sinon en attente). */
  "review.ai_policy": {
    schema: z.enum(["off", "auto", "required"]),
    default: "auto",
  },
  /** Modèle Claude utilisé pour la relecture des fiches. */
  "review.ai_model": {
    schema: z.enum(AI_REVIEW_MODELS),
    default: "claude-opus-5-5",
  },
  /** Jours pendant lesquels un remboursement reste possible après un achat. */
  "refunds.window_days": {
    schema: z.number().int().min(0).max(365),
    default: 14,
  },
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTINGS)[K]["schema"]>;

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}

export async function getSetting<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
  const row = await db.platformSetting.findUnique({ where: { key } });
  const def = SETTINGS[key];
  if (!row) return def.default as SettingValue<K>;
  const parsed = def.schema.safeParse(row.value);
  return (parsed.success ? parsed.data : def.default) as SettingValue<K>;
}

export async function getAllSettings(): Promise<{ [K in SettingKey]: SettingValue<K> }> {
  const rows = await db.platformSetting.findMany();
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(SETTINGS) as SettingKey[]) {
    const row = rows.find((r) => r.key === key);
    const parsed = row ? SETTINGS[key].schema.safeParse(row.value) : null;
    out[key] = parsed?.success ? parsed.data : SETTINGS[key].default;
  }
  return out as { [K in SettingKey]: SettingValue<K> };
}

export async function setSetting<K extends SettingKey>(key: K, value: unknown, actorId: string): Promise<SettingValue<K>> {
  const parsed = SETTINGS[key].schema.parse(value) as SettingValue<K>;
  const previous = await getSetting(key);
  await db.platformSetting.upsert({
    where: { key },
    create: { key, value: parsed, updatedById: actorId },
    update: { value: parsed, updatedById: actorId },
  });
  await audit({
    action: "admin.setting_updated",
    actorId,
    targetType: "setting",
    targetId: key,
    metadata: { from: previous, to: parsed },
  });
  return parsed;
}
