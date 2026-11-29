// Copie l'installateur construit vers le site (public/download) et écrit sa description (version, taille, SHA-256),
// affichée par la page /download. L'empreinte permet à l'utilisateur de vérifier le fichier téléchargé.
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { copyFileSync, createReadStream, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const file = `ai_Reveal-Setup-${pkg.version}.exe`;
const src = path.join(root, "release", file);
const outDir = path.resolve(root, "..", "public", "download");
mkdirSync(outDir, { recursive: true });
const hash = createHash("sha256");
for await (const chunk of createReadStream(src)) hash.update(chunk);
copyFileSync(src, path.join(outDir, file));
const notesFile = path.join(root, "RELEASE_NOTES.md");
let notes = "";
try {
  notes = readFileSync(notesFile, "utf8").trim().slice(0, 4000);
} catch {
  /* pas de notes de version */
}
const info = { version: pkg.version, file, size: statSync(src).size, sha256: hash.digest("hex"), builtAt: new Date().toISOString(), notes };

// Signature par la clé de la plateforme (même format que les paquets) : l'app ne propose une mise à
// jour que si l'annonce est signée par une clé de confiance qu'elle embarque.
function readEnv(file) {
  try {
    return Object.fromEntries(readFileSync(file, "utf8").split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l.trim())).filter(Boolean).map((m) => [m[1], m[2].replace(/^"|"$/g, "")]));
  } catch {
    return {};
  }
}
const env = { ...readEnv(path.resolve(root, "..", ".env")), ...process.env };
const canonical = (v) => (v === null || typeof v !== "object" ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(canonical).join(",")}]` : `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`);
let signed = null;
if (env.PACKAGE_SIGNING_KEY) {
  const key = createPrivateKey({ key: Buffer.from(env.PACKAGE_SIGNING_KEY, "base64"), format: "der", type: "pkcs8" });
  const kid = createHash("sha256").update(createPublicKey(key).export({ format: "der", type: "spki" })).digest("hex").slice(0, 8);
  const payload = canonical(info);
  signed = { payload, signature: `${kid}.${sign(null, Buffer.from(`aimarket-update-v1\n${payload}`, "utf8"), key).toString("base64url")}` };
} else console.warn("! PACKAGE_SIGNING_KEY absente : annonce de mise à jour non signée (les apps ne la proposeront pas).");
writeFileSync(path.join(outDir, "aimarket-desktop.json"), `${JSON.stringify({ ...info, signed }, null, 2)}\n`);
console.log(`${file} → public/download (${Math.round(info.size / 2 ** 20)} Mo, sha256 ${info.sha256})`);
