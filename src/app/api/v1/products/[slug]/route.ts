import { apiError, ok, route } from "@/server/http";
import { getProductPage, verificationOf } from "@/server/catalog/catalog";
import { getCurrentUser } from "@/server/auth/current";

/** GET /api/v1/products/:slug — fiche produit publique. */
export const GET = route<{ params: Promise<{ slug: string }> }>(async (_req, ctx) => {
  const { slug } = await ctx.params;
  const user = await getCurrentUser();
  const page = await getProductPage(slug, user?.id);
  if (!page) return apiError("not_found", 404);
  const { creator, activeVersion, ...product } = page.product;
  const { payoutWallet, userId, ...publicCreator } = creator;
  void payoutWallet; void userId;
  // IA locale : moteur, taille, variantes, fiche du modèle et configuration minimale (jamais les instructions système du créateur).
  const pkg = activeVersion?.package?.status === "APPROVED" ? activeVersion.package : null;
  const cfg = (pkg?.config ?? {}) as Record<string, unknown>;
  const meta = (pkg?.metadata ?? {}) as { model?: Record<string, unknown>; variants?: { label: string; sizeBytes: string; quantization: string | null; minRamGb: number | null; minVramGb: number | null }[]; totalSize?: string };
  const localPackage = pkg
    ? {
        runtime: pkg.runtime,
        metadata: { model: meta.model ?? null, totalSize: meta.totalSize ?? null },
        variants: (meta.variants ?? []).map((v) => ({ label: v.label, sizeBytes: v.sizeBytes, quantization: v.quantization, minRamGb: v.minRamGb, minVramGb: v.minVramGb })),
        card: cfg.card ?? null,
        starters: cfg.starters ?? [],
        presets: ((cfg.presets ?? []) as { id: string; label: string }[]).map((p) => ({ id: p.id, label: p.label })),
        jsonOutput: Boolean(cfg.jsonSchema),
        io: pkg.runtime === "WEB" ? { input: cfg.input ?? "text", output: cfg.output ?? "text" } : { input: "messages", output: "text" },
        requirements: { minRamGb: cfg.minRamGb ?? meta.model?.minRamGb ?? null, minVramGb: cfg.minVramGb ?? meta.model?.minVramGb ?? null, contextSize: cfg.contextSize ?? null, gpu: cfg.gpu ?? null },
      }
    : null;
  return ok({
    ...product,
    reviewChecks: undefined,
    activeVersion: activeVersion ? { version: activeVersion.version, createdAt: activeVersion.createdAt } : null,
    verification: product.status === "PUBLISHED" ? verificationOf(activeVersion) : null,
    localPackage,
    creator: publicCreator,
  });
});
