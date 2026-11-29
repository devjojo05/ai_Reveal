/**
 * Rotation de la clé de chiffrement des secrets (ENCRYPTION_KEY).
 *
 *   1. Générez une clé :  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 *   2. Dans .env : ENCRYPTION_KEY=<nouvelle clé>, ENCRYPTION_KEY_PREVIOUS=<ancienne clé>
 *   3. npm run keys:rotate          (rechiffre tous les secrets avec la nouvelle clé)
 *   4. Retirez ENCRYPTION_KEY_PREVIOUS une fois la commande terminée sans erreur.
 *
 * Idempotent : un secret déjà chiffré avec la clé actuelle n'est pas modifié. À lancer avec
 * l'application arrêtée, ou pendant une période creuse (chaque ligne est mise à jour seule).
 */
import "dotenv/config";
import { db } from "@/server/db";
import { decryptSecret, encryptSecret, needsReencryption } from "@/server/crypto/secrets";

async function rotate<T extends { id: string }>(label: string, rows: T[], get: (r: T) => string | null, set: (id: string, value: string) => Promise<unknown>) {
  let done = 0;
  for (const r of rows) {
    const value = get(r);
    if (!value || !needsReencryption(value)) continue;
    await set(r.id, encryptSecret(decryptSecret(value)));
    done++;
  }
  console.log(`  ${label} : ${done} secret(s) rechiffré(s) sur ${rows.length}`);
  return done;
}

async function main() {
  console.log("Rotation de la clé de chiffrement des secrets…");
  let total = 0;
  total += await rotate("connecteurs", await db.connector.findMany({ select: { id: true, secretEncrypted: true } }), (r) => r.secretEncrypted, (id, v) => db.connector.update({ where: { id }, data: { secretEncrypted: v } }));
  total += await rotate("webhooks", await db.webhookEndpoint.findMany({ select: { id: true, secretEncrypted: true } }), (r) => r.secretEncrypted, (id, v) => db.webhookEndpoint.update({ where: { id }, data: { secretEncrypted: v } }));
  total += await rotate("clés de contenu des modèles", await db.modelPackage.findMany({ select: { id: true, contentKeyEncrypted: true } }), (r) => r.contentKeyEncrypted, (id, v) => db.modelPackage.update({ where: { id }, data: { contentKeyEncrypted: v } }));
  total += await rotate("connexions d'appareils en attente", await db.cliDeviceRequest.findMany({ where: { keyEncrypted: { not: null } }, select: { id: true, keyEncrypted: true } }), (r) => r.keyEncrypted, (id, v) => db.cliDeviceRequest.update({ where: { id }, data: { keyEncrypted: v } }));
  total += await rotate("secrets 2FA hérités", await db.user.findMany({ where: { totpSecretEncrypted: { not: null } }, select: { id: true, totpSecretEncrypted: true } }), (r) => r.totpSecretEncrypted, (id, v) => db.user.update({ where: { id }, data: { totpSecretEncrypted: v } }));
  console.log(`✔ ${total} secret(s) rechiffré(s). Vous pouvez retirer ENCRYPTION_KEY_PREVIOUS.`);
  await db.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
