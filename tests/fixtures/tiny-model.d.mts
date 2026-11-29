/** Minuscule modèle GGUF « llama » complet, généré pour les tests (voir tiny-model.mjs). */
export function buildTinyModel(opts?: {
  name?: string;
  seed?: number;
  license?: string | null;
  chatTemplate?: boolean;
  corrupt?: "nan" | "truncated";
}): Buffer;
