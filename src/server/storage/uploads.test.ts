import { describe, expect, it } from "vitest";
import { contentTypeOf, sniffImage, UPLOAD_KEY_RE, UPLOAD_PATH_RE } from "./uploads";

const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)]);

describe("détection du type d'image par signature binaire", () => {
  it("reconnaît PNG, JPEG, GIF et WEBP", () => {
    expect(sniffImage(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("png");
    expect(sniffImage(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("jpg");
    expect(sniffImage(bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBe("gif");
    expect(sniffImage(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50))).toBe("webp");
  });
  it("refuse SVG, HTML, exécutables et fichiers déguisés", () => {
    expect(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeNull();
    expect(sniffImage(new TextEncoder().encode("<!doctype html><script>"))).toBeNull();
    expect(sniffImage(bytes(0x4d, 0x5a, 0x90, 0x00))).toBeNull(); // MZ (exécutable Windows)
    expect(sniffImage(new Uint8Array([]))).toBeNull();
  });
  it("valide les noms de fichiers servis (pas de traversée de répertoire)", () => {
    expect(UPLOAD_KEY_RE.test("aZ09_-aZ09_-aZ09_-ab.png")).toBe(true);
    expect(UPLOAD_KEY_RE.test("../../etc/passwd")).toBe(false);
    expect(UPLOAD_KEY_RE.test("aZ09_-aZ09_-aZ09_-ab.svg")).toBe(false);
    expect(UPLOAD_PATH_RE.test("/api/v1/files/aZ09_-aZ09_-aZ09_-ab.webp")).toBe(true);
    expect(contentTypeOf("x.jpg")).toBe("image/jpeg");
  });
});
