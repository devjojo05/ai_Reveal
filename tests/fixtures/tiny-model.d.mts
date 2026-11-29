export function buildTinyModel(opts?: {
  name?: string;
  seed?: number;
  license?: string | null;
  chatTemplate?: boolean;
  corrupt?: "nan" | "truncated";
}): Buffer;
