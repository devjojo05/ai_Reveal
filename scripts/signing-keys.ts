/**
 * Paire de clés de signature de la plateforme (ed25519) : paquets validés et licences.
 *
 *   npm run keys:signing            affiche une nouvelle paire
 *   npm run keys:signing -- --write l'ajoute à .env si aucune clé n'y figure
 *
 * PACKAGE_SIGNING_KEY reste sur le serveur (secret). PACKAGE_SIGNING_PUBLIC_KEY est intégrée à
 * l'app de bureau au moment de sa construction : l'app refuse tout paquet ou licence qu'elle ne
 * peut pas vérifier avec cette clé. Changer de clé oblige à redistribuer l'app.
 */
import { existsSync, readFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { generateSigningKeyPair } from "../src/lib/packages/signing";

const pair = generateSigningKeyPair();
const lines = `PACKAGE_SIGNING_KEY=${pair.privateKey}\nPACKAGE_SIGNING_PUBLIC_KEY=${pair.publicKey}\n`;
if (process.argv.includes("--write")) {
  const file = path.resolve(".env");
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (/^PACKAGE_SIGNING_KEY=.+/m.test(current)) {
    console.log("✔ .env contient déjà PACKAGE_SIGNING_KEY : rien n'a été modifié.");
  } else {
    appendFileSync(file, `${current.endsWith("\n") || !current ? "" : "\n"}\n# Signature des paquets et licences (générée par npm run keys:signing)\n${lines}`);
    console.log("✔ Clés de signature ajoutées à .env (la clé privée ne doit jamais quitter le serveur).");
  }
} else {
  console.log(lines);
}
