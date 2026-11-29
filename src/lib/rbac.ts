/**
 * Rôles et permissions. Une seule source de vérité, utilisée côté serveur
 * (contrôle d'accès réel) et côté interface (affichage des menus).
 */
export const ROLES = ["USER", "CREATOR", "DEVELOPER", "ENTERPRISE", "ADMIN", "SUPER_ADMIN"] as const;
export type RoleName = (typeof ROLES)[number];

export const PERMISSIONS = {
  "dashboard.access": ["USER", "CREATOR", "DEVELOPER", "ENTERPRISE", "ADMIN", "SUPER_ADMIN"],
  "studio.access": ["CREATOR", "SUPER_ADMIN"],
  "developer.access": ["DEVELOPER", "CREATOR", "ENTERPRISE", "SUPER_ADMIN"],
  "admin.access": ["ADMIN", "SUPER_ADMIN"],
  "admin.audit.read": ["ADMIN", "SUPER_ADMIN"],
  "admin.users.manage": ["ADMIN", "SUPER_ADMIN"],
  "admin.settings.write": ["SUPER_ADMIN"],
  "admin.roles.grant": ["SUPER_ADMIN"],
} as const satisfies Record<string, readonly RoleName[]>;

export type Permission = keyof typeof PERMISSIONS;

export function hasPermission(roles: readonly RoleName[], permission: Permission): boolean {
  const allowed: readonly RoleName[] = PERMISSIONS[permission];
  return roles.some((r) => allowed.includes(r));
}

export function isRoleName(value: string): value is RoleName {
  return (ROLES as readonly string[]).includes(value);
}
