import { describe, expect, it } from "vitest";
import { hasPermission, isRoleName } from "./rbac";

describe("rbac", () => {
  it("un utilisateur simple n'accède pas à l'administration", () => {
    expect(hasPermission(["USER"], "dashboard.access")).toBe(true);
    expect(hasPermission(["USER"], "admin.access")).toBe(false);
  });
  it("un admin lit l'audit mais ne modifie pas les réglages", () => {
    expect(hasPermission(["USER", "ADMIN"], "admin.audit.read")).toBe(true);
    expect(hasPermission(["USER", "ADMIN"], "admin.settings.write")).toBe(false);
  });
  it("le super admin peut tout faire", () => {
    expect(hasPermission(["SUPER_ADMIN"], "admin.settings.write")).toBe(true);
    expect(hasPermission(["SUPER_ADMIN"], "admin.roles.grant")).toBe(true);
  });
  it("valide les noms de rôles", () => {
    expect(isRoleName("CREATOR")).toBe(true);
    expect(isRoleName("ROOT")).toBe(false);
  });
});
