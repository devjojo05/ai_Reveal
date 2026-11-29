import type { ManifestVariant, PackageManifest } from "../../../src/lib/packages/signing";
import type { VariantChoice } from "../shared/ipc";

/**
 * Variantes d'un modèle (plusieurs quantifications du même GGUF) : seule la variante choisie est
 * téléchargée et déchiffrée. Par défaut, l'app choisit la plus précise qui tient entièrement sur la
 * carte graphique, sinon la plus précise qui tient en mémoire, sinon la plus légère.
 */

export function variantsOf(manifest: PackageManifest): ManifestVariant[] {
  if (manifest.runtime !== "LLAMA_CPP") return [];
  if (manifest.variants?.length) return manifest.variants;
  // Paquets signés avant les variantes : un modèle unique.
  return manifest.files
    .filter((f) => f.role === "MODEL")
    .map((f) => ({ fileId: f.id, label: f.path.replace(/\.gguf$/i, ""), sizeBytes: f.size, quantization: null, minRamGb: null, minVramGb: null }));
}

export function recommendVariant(variants: ManifestVariant[], hw: { vramGb: number | null; ramGb: number }): string | null {
  if (!variants.length) return null;
  const bySize = [...variants].sort((a, b) => Number(BigInt(b.sizeBytes) - BigInt(a.sizeBytes)));
  const gpu = hw.vramGb ? bySize.find((v) => v.minVramGb != null && v.minVramGb <= hw.vramGb! * 0.9) : undefined;
  if (gpu) return gpu.fileId;
  const ram = bySize.find((v) => (v.minRamGb ?? Number(BigInt(v.sizeBytes) / 2n ** 30n) * 1.2) <= hw.ramGb * 0.7);
  return (ram ?? bySize[bySize.length - 1]!).fileId;
}

/** Fichiers à télécharger et déchiffrer : tout sauf les autres variantes. */
export function filesFor(manifest: PackageManifest, variant: string | null | undefined): Set<string> {
  const variants = variantsOf(manifest);
  const chosen = variant && variants.some((v) => v.fileId === variant) ? variant : variants[0]?.fileId;
  const others = new Set(variants.map((v) => v.fileId).filter((id) => id !== chosen));
  return new Set(manifest.files.filter((f) => !others.has(f.id)).map((f) => f.id));
}

export function variantChoices(manifest: PackageManifest, selected: string | null, recommended: string | null, done: Record<string, { done: boolean }>): VariantChoice[] {
  return variantsOf(manifest).map((v) => ({
    fileId: v.fileId,
    label: v.label,
    sizeBytes: Number(v.sizeBytes),
    quantization: v.quantization,
    minRamGb: v.minRamGb,
    minVramGb: v.minVramGb,
    recommended: v.fileId === recommended,
    selected: v.fileId === selected,
    downloaded: Boolean(done[v.fileId]?.done),
  }));
}
