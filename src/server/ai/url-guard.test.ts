import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { guardedFetch, guardedLookup, isPrivateAddress, UnsafeUrlError } from "./url-guard";

afterEach(() => {
  delete process.env.ALLOW_PRIVATE_URLS;
});

const lookup = (host: string, all = false) =>
  new Promise<{ err: Error | null; address: unknown }>((resolve) => guardedLookup(host, { all }, (err, address) => resolve({ err, address })));

describe("requêtes sortantes (SSRF, DNS rebinding)", () => {
  it("reconnaît les adresses internes", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.1", "172.16.5.5", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700::1111"]) expect(isPrivateAddress(ip)).toBe(false);
  });

  it("refuse à la connexion un nom qui résout vers une adresse interne", async () => {
    process.env.ALLOW_PRIVATE_URLS = "false";
    const r = await lookup("localhost");
    expect(r.err).toBeInstanceOf(UnsafeUrlError);
    const all = await lookup("localhost", true);
    expect(all.err).toBeInstanceOf(UnsafeUrlError);
    await expect(guardedFetch("http://127.0.0.1:9/")).rejects.toBeInstanceOf(UnsafeUrlError);
  });

  it("transmet méthode, en-têtes et corps, et ne suit pas les redirections", async () => {
    process.env.ALLOW_PRIVATE_URLS = "true";
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        if (req.url === "/redirect") {
          res.writeHead(302, { location: "http://169.254.169.254/" });
          return res.end();
        }
        res.writeHead(201, { "content-type": "application/json", "x-test": "1" });
        res.end(JSON.stringify({ method: req.method, auth: req.headers.authorization, body }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://localhost:${(server.address() as AddressInfo).port}`;
    try {
      const res = await guardedFetch(`${base}/echo`, { method: "POST", headers: { authorization: "Bearer x", "content-type": "application/json" }, body: '{"a":1}' });
      expect(res.status).toBe(201);
      expect(res.headers.get("x-test")).toBe("1");
      expect(await res.json()).toEqual({ method: "POST", auth: "Bearer x", body: '{"a":1}' });
      const redirect = await guardedFetch(`${base}/redirect`);
      expect(redirect.status).toBe(302);
    } finally {
      server.close();
    }
  });
});
