// Construit la CLI « aimarket » en un seul fichier ESM (Node 20+), sans dépendance à installer.
// Sortie : cli/dist/aimarket.mjs, copiée dans public/cli/ pour être téléchargée depuis le site.
import { build } from "esbuild";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const pkg = JSON.parse(await readFile(path.join(root, "cli", "package.json"), "utf8"));
const out = path.join(root, "cli", "dist", "aimarket.mjs");

await build({
  entryPoints: [path.join(root, "cli", "src", "index.ts")],
  outfile: out,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  minify: true,
  legalComments: "none",
  banner: { js: "#!/usr/bin/env node" },
  define: { __CLI_VERSION__: JSON.stringify(pkg.version) },
  logLevel: "warning",
});

await mkdir(path.join(root, "public", "cli"), { recursive: true });
await copyFile(out, path.join(root, "public", "cli", "aimarket.mjs"));

// Schéma JSON d'aimarket.json, généré depuis le même schéma que la CLI (aide dans l'éditeur).
const schemaGen = path.join(root, "cli", "dist", "schema-gen.mjs");
await build({ entryPoints: [path.join(root, "cli", "src", "schema.ts")], outfile: schemaGen, bundle: true, platform: "node", format: "esm", target: "node20", logLevel: "warning" });
const { buildSchema } = await import(pathToFileURL(schemaGen).href);
await writeFile(path.join(root, "public", "cli", "aimarket.schema.json"), `${JSON.stringify(buildSchema(), null, 2)}
`, "utf8");
console.log(`aimarket ${pkg.version} → cli/dist/aimarket.mjs, public/cli/aimarket.mjs`);
