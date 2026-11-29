// Construit l'app de bureau : processus principal et preloads (esbuild), interface (Vite + React + Tailwind).
// La clé publique de signature de la plateforme est intégrée ici : l'app refuse tout paquet ou licence
// qu'elle ne peut pas vérifier avec elle.
import { build as esbuild } from "esbuild";
import { build as vite } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { readFileSync, existsSync, rmSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const repo = path.resolve(root, "..");
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));

function readEnv(file) {
  if (!existsSync(file)) return {};
  return Object.fromEntries(
    readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]),
  );
}
const env = { ...readEnv(path.join(repo, ".env")), ...process.env };
// Clé actuelle + clé(s) suivante(s) (rotation sans casser les apps installées).
const signingKeys = [env.PACKAGE_SIGNING_PUBLIC_KEY, ...(env.PACKAGE_SIGNING_PUBLIC_KEYS_NEXT ?? "").split(",")].map((k) => (k ?? "").trim()).filter(Boolean);
if (!signingKeys.length) console.warn("! PACKAGE_SIGNING_PUBLIC_KEY absente : l'app refusera tous les paquets (Configuration requise). Voir npm run keys:signing.");
const server = env.AIMARKET_DESKTOP_SERVER || env.APP_URL || "http://localhost:3000";

rmSync(path.join(root, "dist"), { recursive: true, force: true });

const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  sourcemap: false,
  logLevel: "warning",
  external: ["electron", "node-llama-cpp"],
  define: {
    __SIGNING_PUBLIC_KEYS__: JSON.stringify(signingKeys),
    __DEFAULT_SERVER__: JSON.stringify(server),
    __APP_VERSION__: JSON.stringify(process.env.AIMARKET_BUILD_VERSION || pkg.version), // AIMARKET_BUILD_VERSION : tests de mise à jour uniquement
    __CLI_VERSION__: JSON.stringify(`desktop-${pkg.version}`),
  },
};
await esbuild({ ...common, entryPoints: [path.join(root, "src/main/main.ts")], outfile: path.join(root, "dist/main.js") });
await esbuild({ ...common, entryPoints: [path.join(root, "src/preload.ts")], outfile: path.join(root, "dist/preload.js") });
await esbuild({ ...common, entryPoints: [path.join(root, "src/sandbox-preload.ts")], outfile: path.join(root, "dist/sandbox-preload.js") });

await vite({
  root: path.join(root, "src/renderer"),
  base: "./",
  logLevel: "warn",
  plugins: [react(), tailwind()],
  build: { outDir: path.join(root, "dist/renderer"), emptyOutDir: true, target: "chrome140", chunkSizeWarningLimit: 2000 },
});
console.log(`ai_Reveal Bureau ${pkg.version} → desktop/dist (serveur par défaut : ${server})`);
