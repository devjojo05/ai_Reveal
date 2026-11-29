import { z } from "zod";
import { db } from "./db";
import { audit } from "./audit";
import { AI_REVIEW_MODELS } from "./review/models";

export const SETTINGS = {
  "commission.standard_bps": {
    schema: z.number().int().min(0).max(5000),
    default: 1000,
  },
  "signup.enabled": {
    schema: z.boolean(),
    default: true,
  },
  "affiliate.platform_bps": {
    schema: z.number().int().min(0).max(5000),
    default: 200,
  },
  "affiliate.hold_days": {
    schema: z.number().int().min(0).max(180),
    default: 30,
  },
  "program.enabled": {
    schema: z.boolean(),
    default: true,
  },
  "program.founder_slots": {
    schema: z.number().int().min(0).max(10_000),
    default: 100,
  },
  "program.founder_commission_bps": {
    schema: z.number().int().min(0).max(5000),
    default: 500,
  },
  "program.founder_months": {
    schema: z.number().int().min(1).max(60),
    default: 12,
  },
  "program.ambassador_bps": {
    schema: z.number().int().min(0).max(5000),
    default: 500,
  },
  "program.referral_discount_bps": {
    schema: z.number().int().min(0).max(9000),
    default: 2000,
  },
  "program.ambassador_months": {
    schema: z.number().int().min(1).max(60),
    default: 12,
  },
  "playground.daily_runs": {
    schema: z.number().int().min(0).max(100),
    default: 5,
  },
  "products.require_review": {
    schema: z.boolean(),
    default: true,
  },
  "payouts.minimum": {
    schema: z.number().int().min(0).max(100000),
    default: 10,
  },
  "storage.creator_quota_gb": {
    schema: z.number().int().min(1).max(100_000),
    default: 200,
  },
  "review.auto": {
    schema: z.boolean(),
    default: true,
  },
  "review.max_load_gb": {
    schema: z.number().int().min(1).max(512),
    default: 16,
  },
  "review.ai_policy": {
    schema: z.enum(["off", "auto", "required"]),
    default: "auto",
  },
  "review.ai_model": {
    schema: z.enum(AI_REVIEW_MODELS),
    default: "claude-opus-5-5",
  },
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
