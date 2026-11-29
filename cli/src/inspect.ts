import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { ByteReader, GgufError, readGguf, summarize, type ModelSummary } from "../../src/lib/packages/gguf";

/**
 * Lecture de l'en-tête d'un fichier GGUF sur le disque (sans charger les poids) : nom, architecture,
 * quantification, contexte, licence. Sert à pré-remplir aimarket.json et à refuser tôt un mauvais fichier.
 */
export async function inspectGguf(file: string): Promise<ModelSummary & { sizeBytes: number }> {
  const info = await stat(file);
  const stream = createReadStream(file, { highWaterMark: 1 << 20 });
  const it = stream[Symbol.asyncIterator]();
  try {
    const gguf = await readGguf(new ByteReader(async () => {
      const r = await it.next();
      return r.done ? null : (r.value as Buffer);
    }));
    return { ...summarize(gguf), sizeBytes: info.size };
  } catch (e) {
    const code = e instanceof GgufError ? e.code : e instanceof Error ? e.message : String(e);
    throw new Error(code === "not_gguf" ? "pas un fichier GGUF (il doit commencer par « GGUF »)" : code === "gguf_version_unsupported" ? "version de GGUF non prise en charge (v2 ou v3 attendue)" : code === "gguf_truncated" ? "fichier incomplet (téléchargement interrompu ?)" : code);
  } finally {
    stream.destroy();
  }
}

/** « Qwen2.5-0.5B-Instruct » → « Qwen2.5 0.5B Instruct ». */
export const prettyModelName = (raw: string) => raw.replace(/[-_]+/g, " ").replace(/\s+/g, " ").replace(/\bgguf\b/gi, "").trim();

export const human = (n: number) => (n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(2)} Go` : n >= 2 ** 20 ? `${(n / 2 ** 20).toFixed(1)} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);
