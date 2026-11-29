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
