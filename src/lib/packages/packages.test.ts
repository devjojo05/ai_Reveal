import { randomBytes } from "node:crypto";
import { mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStreamDecryptor, decryptFile, encryptedSizeOf, encryptFile, HEADER_SIZE, newContentKey, PackageFormatError } from "./format";
import { generateDeviceKeyPair, isDevicePublicKey, keyContext, openOnDevice, sealForDevice } from "./sealed";
import { canonicalJson, generateSigningKeyPair, loadPrivateKey, signDocument, verifyDocument } from "./signing";
import { buildGgufHeader, ByteReader, GgufError, readGguf, summarize } from "./gguf";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "aim-pkg-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const fail = (code: string) => (e: unknown) => e instanceof PackageFormatError && e.code === code;

describe("format chiffré AIMENC01", () => {
  it.each([0, 1, 1023, 1024, 1025, 3584])("chiffre puis déchiffre %i octets à l'identique", async (size) => {
    const key = newContentKey();
    const plain = randomBytes(size);
    const src = path.join(dir, `p${size}`);
    await writeFile(src, plain);
    const r = await encryptFile(src, `${src}.enc`, key, { chunkSize: 1024 });
    expect(r.size).toBe(BigInt(size));
    expect(r.encryptedSize).toBe(encryptedSizeOf(BigInt(size), 1024));
    expect(BigInt((await readFile(`${src}.enc`)).length)).toBe(r.encryptedSize);
    const out = await decryptFile(`${src}.enc`, `${src}.dec`, key, { expectedSha256Plain: r.sha256Plain });
    expect(out.sha256Plain).toBe(r.sha256Plain);
    expect((await readFile(`${src}.dec`)).equals(plain)).toBe(true);
  });

  it("détecte un octet modifié, deux blocs inversés, un fichier tronqué, une mauvaise clé", async () => {
    const key = newContentKey();
    const src = path.join(dir, "t");
    await writeFile(src, randomBytes(3000));
    const r = await encryptFile(src, `${src}.enc`, key, { chunkSize: 1024 });
    const enc = await readFile(`${src}.enc`);

    const flipped = Buffer.from(enc);
    flipped[HEADER_SIZE + 10]! ^= 1;
    await writeFile(`${src}.f`, flipped);
    await expect(decryptFile(`${src}.f`, `${src}.out`, key)).rejects.toSatisfy(fail("chunk_authentication_failed"));

    const c = 1024 + 16;
    const swapped = Buffer.concat([enc.subarray(0, HEADER_SIZE), enc.subarray(HEADER_SIZE + c, HEADER_SIZE + 2 * c), enc.subarray(HEADER_SIZE, HEADER_SIZE + c), enc.subarray(HEADER_SIZE + 2 * c)]);
    await writeFile(`${src}.s`, swapped);
    await expect(decryptFile(`${src}.s`, `${src}.out`, key)).rejects.toSatisfy(fail("chunk_authentication_failed"));

    await writeFile(`${src}.tr`, enc.subarray(0, enc.length - 5));
    await expect(decryptFile(`${src}.tr`, `${src}.out`, key)).rejects.toSatisfy(fail("size_mismatch"));

    await expect(decryptFile(`${src}.enc`, `${src}.out`, newContentKey())).rejects.toSatisfy(fail("chunk_authentication_failed"));
    await expect(decryptFile(`${src}.enc`, `${src}.out`, key, { expectedSha256Plain: "0".repeat(64) })).rejects.toSatisfy(fail("plain_hash_mismatch"));
    // Aucun fichier partiel n'est laissé après un échec.
    await expect(open(`${src}.out`)).rejects.toThrow();
    expect(r.sha256Encrypted).toMatch(/^[0-9a-f]{64}$/);
  });

  it("se déchiffre en flux, quel que soit le découpage des morceaux reçus", async () => {
    const key = newContentKey();
    const src = path.join(dir, "stream");
    const plain = randomBytes(5000);
    await writeFile(src, plain);
    const r = await encryptFile(src, `${src}.enc`, key, { chunkSize: 1024 });
    const enc = await readFile(`${src}.enc`);
    const parts: Buffer[] = [];
    const d = createStreamDecryptor(key, (p) => void parts.push(p));
    for (let i = 0; i < enc.length; ) {
      const n = 1 + Math.floor(Math.random() * 700);
      await d.push(enc.subarray(i, i + n));
      i += n;
    }
    const res = d.end();
    expect(res.sha256Plain).toBe(r.sha256Plain);
    expect(res.sha256Encrypted).toBe(r.sha256Encrypted);
    expect(Buffer.concat(parts).equals(plain)).toBe(true);

    const extra = createStreamDecryptor(key);
    await expect(extra.push(Buffer.concat([enc, Buffer.from("x")]))).rejects.toSatisfy(fail("trailing_data"));
  });
});

describe("clé remise à un appareil", () => {
  it("seul l'appareil visé l'ouvre, pour ce paquet", () => {
    const device = generateDeviceKeyPair();
    const other = generateDeviceKeyPair();
    const key = newContentKey();
    expect(isDevicePublicKey(device.publicKey)).toBe(true);
    expect(isDevicePublicKey("abc")).toBe(false);
    const sealed = sealForDevice(key, device.publicKey, keyContext("pkg1", "dev1"));
    expect(openOnDevice(sealed, device.privateKey, keyContext("pkg1", "dev1")).equals(key)).toBe(true);
    expect(() => openOnDevice(sealed, other.privateKey, keyContext("pkg1", "dev1"))).toThrow();
    expect(() => openOnDevice(sealed, device.privateKey, keyContext("pkg2", "dev1"))).toThrow();
    expect(sealForDevice(key, device.publicKey, "c")).not.toBe(sealForDevice(key, device.publicKey, "c"));
  });
});

describe("signatures de la plateforme", () => {
  it("JSON canonique stable, signature vérifiable, falsification et confusion de types refusées", () => {
    expect(canonicalJson({ b: 1, a: [2, { d: undefined, c: 3n }] })).toBe('{"a":[2,{"c":"3"}],"b":1}');
    const pair = generateSigningKeyPair();
    const priv = loadPrivateKey(pair.privateKey);
    const doc = { packageId: "p", files: [{ sha256Encrypted: "ab" }] };
    const { payload, signature } = signDocument("package", doc, priv);
    expect(verifyDocument("package", payload, signature, pair.publicKey)).toBe(true);
    expect(verifyDocument("package", payload.replace("ab", "ac"), signature, pair.publicKey)).toBe(false);
    expect(verifyDocument("licence", payload, signature, pair.publicKey)).toBe(false);
    expect(verifyDocument("package", payload, signature, generateSigningKeyPair().publicKey)).toBe(false);
  });

  it("rotation : l'app fait confiance à plusieurs clés et choisit la bonne par son identifiant", () => {
    const current = generateSigningKeyPair();
    const next = generateSigningKeyPair();
    const signed = signDocument("licence", { a: 1 }, loadPrivateKey(next.privateKey));
    expect(signed.signature).toMatch(/^[0-9a-f]{8}\./);
    expect(verifyDocument("licence", signed.payload, signed.signature, [current.publicKey, next.publicKey])).toBe(true);
    expect(verifyDocument("licence", signed.payload, signed.signature, [current.publicKey])).toBe(false);
    // Signature historique, sans identifiant : toujours vérifiable.
    const legacy = signed.signature.slice(9);
    expect(verifyDocument("licence", signed.payload, legacy, [current.publicKey, next.publicKey])).toBe(true);
  });
});

describe("métadonnées GGUF", () => {
  it("lit l'architecture, la quantification, le contexte et la taille du vocabulaire", async () => {
    const buf = buildGgufHeader({
      "general.architecture": "llama", "general.name": "Mini", "general.file_type": 15,
      "llama.context_length": 8192, "llama.block_count": 16, "tokenizer.ggml.tokens": ["a", "b", "c"],
      "tokenizer.chat_template": "{{ messages }}",
    });
    let sent = false;
    const info = await readGguf(new ByteReader(async () => (sent ? null : ((sent = true), buf))));
    expect(summarize(info)).toMatchObject({ architecture: "llama", name: "Mini", quantization: "Q4_K_M", contextLength: 8192, layers: 16, vocabSize: 3, hasChatTemplate: true });
  });

  it("refuse un fichier qui n'est pas un modèle GGUF, ou tronqué", async () => {
    const one = (b: Buffer) => { let s = false; return new ByteReader(async () => (s ? null : ((s = true), b))); };
    await expect(readGguf(one(Buffer.from("MZ\x90\x00 pas un modèle")))).rejects.toSatisfy((e) => e instanceof GgufError && e.code === "not_gguf");
    await expect(readGguf(one(buildGgufHeader({ "general.architecture": "llama" }).subarray(0, 30)))).rejects.toSatisfy((e) => e instanceof GgufError && e.code === "gguf_truncated");
  });
});

describe("annonce de mise à jour de l'app", () => {
  it("signée par la plateforme ; une annonce modifiée ou signée pour un autre usage est refusée", async () => {
    const { generateSigningKeyPair, loadPrivateKey, signDocument, verifyDocument } = await import("./signing");
    const keys = generateSigningKeyPair();
    const ann = { version: "1.2.0", file: "ai_Reveal-Setup-1.2.0.exe", size: 100, sha256: "a".repeat(64), notes: "" };
    const { payload, signature } = signDocument("update", ann, loadPrivateKey(keys.privateKey));
    expect(verifyDocument("update", payload, signature, keys.publicKey)).toBe(true);
    expect(verifyDocument("update", payload.replace("1.2.0", "9.9.9"), signature, keys.publicKey)).toBe(false);
    expect(verifyDocument("package", payload, signature, keys.publicKey)).toBe(false);
  });
});
