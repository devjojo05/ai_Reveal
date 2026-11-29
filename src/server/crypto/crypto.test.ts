import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { generateToken, hashToken } from "./tokens";
import { decryptSecret, encryptSecret, maskSecret } from "./secrets";

describe("jetons", () => {
  it("sont uniques et hachés de façon déterministe", () => {
    const a = generateToken();
    expect(a).not.toBe(generateToken());
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(hashToken(a)).toBe(hashToken(a));
    expect(hashToken(a)).not.toContain(a);
  });
});

describe("chiffrement des secrets", () => {
  beforeAll(() => {
    process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
  });
  it("chiffre et déchiffre", () => {
    const c = encryptSecret("sk-test-123456");
    expect(c).not.toContain("sk-test");
    expect(decryptSecret(c)).toBe("sk-test-123456");
  });
  it("détecte toute altération", () => {
    const c = encryptSecret("secret");
    const parts = c.split(".");
    parts[3] = Buffer.from("autre").toString("base64");
    expect(() => decryptSecret(parts.join("."))).toThrow();
  });
  it("masque les secrets à l'affichage", () => {
    expect(maskSecret("sk-abcdefghij1234")).toBe("sk-…1234");
  });
});

describe("rotation de la clé de chiffrement", () => {
  it("garde lisibles les secrets de l'ancienne clé (v1 et v2), et signale ceux à rechiffrer", async () => {
    const { createCipheriv, randomBytes: rb } = await import("node:crypto");
    const { currentKeyId, needsReencryption } = await import("./secrets");
    const oldKey = rb(32).toString("base64");
    const newKey = rb(32).toString("base64");
    // Secret historique au format v1, chiffré avec l'ancienne clé.
    const iv = rb(12);
    const c = createCipheriv("aes-256-gcm", Buffer.from(oldKey, "base64"), iv);
    const data = Buffer.concat([c.update("ancien-secret", "utf8"), c.final()]);
    const v1 = ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")].join(".");

    process.env.ENCRYPTION_KEY = oldKey;
    const v2old = encryptSecret("secret-v2");
    expect(v2old.split(".")[1]).toBe(currentKeyId());

    process.env.ENCRYPTION_KEY = newKey;
    process.env.ENCRYPTION_KEY_PREVIOUS = oldKey;
    expect(decryptSecret(v1)).toBe("ancien-secret");
    expect(decryptSecret(v2old)).toBe("secret-v2");
    expect(needsReencryption(v1)).toBe(true);
    expect(needsReencryption(v2old)).toBe(true);
    const fresh = encryptSecret(decryptSecret(v2old));
    expect(needsReencryption(fresh)).toBe(false);

    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    expect(() => decryptSecret(v2old)).toThrow(/clé inconnue/);
    expect(decryptSecret(fresh)).toBe("secret-v2");
  });
});
