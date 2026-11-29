import { describe, expect, it } from "vitest";
import { safeNext } from "./safe-next";

describe("safeNext", () => {
  it("accepte les chemins internes", () => {
    expect(safeNext("/admin")).toBe("/admin");
    expect(safeNext("/dashboard?tab=1")).toBe("/dashboard?tab=1");
  });
  it.each(["https://evil.com", "//evil.com", "/\\evil.com", "javascript:alert(1)", "", null, undefined])(
    "refuse %s",
    (v) => expect(safeNext(v)).toBe("/dashboard"),
  );
});
