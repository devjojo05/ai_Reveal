import { z } from "zod";
import { FIELDS } from "./fields";
import { manifestSchema } from "./manifest";

/**
 * Schéma JSON d'aimarket.json (servi sur /cli/aimarket.schema.json) : les éditeurs (VS Code…)
 * complètent et expliquent chaque champ, et soulignent les erreurs avant même la CLI.
 */
export function buildSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(manifestSchema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  // Descriptions et exemples, champ par champ.
  const annotate = (node: Record<string, unknown> | undefined, path: string[]) => {
    if (!node || typeof node !== "object") return;
    const key = path.join(".");
    const doc = FIELDS[key];
    if (doc && path.length) node.description = doc.example ? `${doc.help}\n\nExemple : ${doc.example}` : doc.help;
    const props = node.properties as Record<string, Record<string, unknown>> | undefined;
    if (props) for (const [k, v] of Object.entries(props)) annotate(v, [...path, k]);
    const items = node.items as Record<string, unknown> | undefined;
    if (items) annotate(items, [...path, "*"]);
    for (const alt of ["anyOf", "oneOf", "allOf"] as const) for (const sub of (node[alt] as Record<string, unknown>[] | undefined) ?? []) annotate(sub, path);
  };
  annotate(schema, []);
  return { ...schema, title: "aimarket.json", description: "Manifeste d'une IA publiée sur ai_Reveal (aimarket deploy / aimarket publish)." };
}
