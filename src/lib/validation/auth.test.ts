import { describe, expect, it } from "vitest";
import { displayNameSchema, emailSchema } from "./auth";

describe("validation", () => {
  it("normalise l'e-mail en minuscules et refuse les adresses invalides", () => {
    expect(emailSchema.parse("  Alice@Example.COM ")).toBe("alice@example.com");
    expect(emailSchema.safeParse("pas-un-email").success).toBe(false);
  });
  it.each([
    ["A", "name_too_short"],
    ["x".repeat(61), "name_too_long"],
    ["<script>", "name_invalid"],
  ])("refuse le nom %s", (name, code) => {
    const r = displayNameSchema.safeParse(name);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe(code);
  });
});
