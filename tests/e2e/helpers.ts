import { generateKeyPairSync, sign as edSign } from "node:crypto";
import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import type { PrismaClient } from "@prisma/client";
import type { S3Upload } from "../../src/server/packages/blob";

export const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";

export async function removeStoredFiles(db: PrismaClient, creatorIds: string[]) {
  const { removeBlob } = await import("../../src/server/packages/blob");
  const files = await db.packageFile.findMany({
    where: { hosting: "PLATFORM", storageKey: { not: null }, package: { product: { creatorId: { in: creatorIds } } } },
    select: { storageKey: true, s3Upload: true },
  });
  for (const f of files) await removeBlob(f.storageKey!, f.s3Upload as S3Upload | null);
}

export function makeWallet() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const address = new PublicKey(publicKey.export({ format: "der", type: "spki" }).subarray(-32)).toBase58();
  return { address, sign: (message: string) => bs58.encode(edSign(null, Buffer.from(message, "utf8"), privateKey)) };
}

export class Client {
  cookie = "";
  wallet = makeWallet();
  constructor(public ip = `203.0.113.${Math.floor(Math.random() * 250)}`) {}

  async call(path: string, init: { method?: string; body?: unknown; bearer?: string; origin?: boolean; auth?: boolean } = {}) {
    const headers: Record<string, string> = { "x-forwarded-for": this.ip };
    if (init.origin !== false) headers.origin = new URL(BASE).origin;
    if (init.body !== undefined) headers["content-type"] = "application/json";
    if (this.cookie && !init.bearer && init.auth !== false) headers.cookie = this.cookie;
    if (init.bearer) headers.authorization = `Bearer ${init.bearer}`;
    const res = await fetch(BASE + path, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      redirect: "manual",
    });
    const setCookie = res.headers.getSetCookie().find((c) => /^(__Host-)?aim_session=/.test(c));
    if (setCookie && init.auth !== false) this.cookie = setCookie.split(";")[0]!;
    const json = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
    return { status: res.status, json, res, setCookie };
  }

  async login() {
    const c = await this.call("/api/v1/auth/wallet", { body: { address: this.wallet.address } });
    if (c.status !== 200) throw new Error(`défi refusé : ${c.status} ${JSON.stringify(c.json)}`);
    const r = await this.call("/api/v1/auth/wallet", { body: { address: this.wallet.address, nonce: c.json.data.nonce, signature: this.wallet.sign(c.json.data.message) } });
    if (r.status !== 200) throw new Error(`connexion refusée : ${r.status} ${JSON.stringify(r.json)}`);
    return r;
  }
}
