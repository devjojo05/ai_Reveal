/**
 * Attribue un rôle d'administration à un compte existant.
 *
 *   npm run admin:promote -- <adresse de wallet>         → SUPER_ADMIN
 *   npm run admin:promote -- <adresse de wallet> ADMIN   → ADMIN
 * (une adresse e-mail confirmée du compte fonctionne aussi)
 *
 * Seul moyen de créer le premier super administrateur (aucune route web ne le permet).
 */
import "dotenv/config";
import { PrismaClient, type Role } from "@prisma/client";

const allowed: Role[] = ["ADMIN", "SUPER_ADMIN"];

async function main() {
  const [emailArg, roleArg = "SUPER_ADMIN"] = process.argv.slice(2);
  if (!emailArg) throw new Error("Usage : npm run admin:promote -- <adresse de wallet | email> [ADMIN|SUPER_ADMIN]");
  const role = roleArg.toUpperCase() as Role;
  if (!allowed.includes(role)) throw new Error(`Rôle refusé : ${roleArg} (ADMIN ou SUPER_ADMIN)`);

  const db = new PrismaClient();
  try {
    const id = emailArg.trim();
    const user = id.includes("@")
      ? await db.user.findUnique({ where: { email: id.toLowerCase() } })
      : (await db.walletLink.findUnique({ where: { address: id }, include: { user: true } }))?.user ?? null;
    if (!user) throw new Error(`Aucun compte pour ${id}. Connectez-vous d'abord une fois avec ce wallet sur /login.`);
    await db.userRole.upsert({
      where: { userId_role: { userId: user.id, role } },
      create: { userId: user.id, role },
      update: {},
    });
    await db.auditLog.create({
      data: { action: "admin.role_granted", targetType: "user", targetId: user.id, metadata: { role, via: "cli" } },
    });
    console.log(`✔ ${id} a maintenant le rôle ${role}.`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
