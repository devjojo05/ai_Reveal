import { app, safeStorage } from "electron";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export interface StoredMessage { role: "user" | "assistant"; text: string }
export interface Conversation { id: string; title: string; createdAt: string; updatedAt: string; messages: StoredMessage[] }

const KEY = /^[A-Za-z0-9_-]{1,80}$/;
const ID = /^[0-9a-f-]{36}$/;
const MAX_PER_KEY = 200;
const MAX_BYTES = 2 * 1024 * 1024;

const root = () => path.join(app.getPath("userData"), "conversations");
function dirFor(key: string) {
  if (!KEY.test(key)) throw new Error("invalid_key");
  return path.join(root(), key);
}
function fileFor(key: string, id: string) {
  if (!ID.test(id)) throw new Error("invalid_id");
  return path.join(dirFor(key), `${id}.chat`);
}

function encode(c: Conversation): Buffer {
  const json = JSON.stringify(c);
  if (safeStorage.isEncryptionAvailable()) return Buffer.concat([Buffer.from("ENC1"), safeStorage.encryptString(json)]);
  return Buffer.from(`JSON${json}`, "utf8");
}

function decode(b: Buffer): Conversation | null {
  try {
    const tag = b.subarray(0, 4).toString("ascii");
    const json = tag === "ENC1" ? safeStorage.decryptString(b.subarray(4)) : tag === "JSON" ? b.subarray(4).toString("utf8") : null;
    return json ? (JSON.parse(json) as Conversation) : null;
  } catch {
    return null;
  }
}

export async function listConversations(key: string) {
  const dir = dirFor(key);
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".chat"));
  const out: { id: string; title: string; updatedAt: string; count: number }[] = [];
  for (const n of names) {
    const c = decode(await readFile(path.join(dir, n)).catch(() => Buffer.alloc(0)));
    if (c) out.push({ id: c.id, title: c.title, updatedAt: c.updatedAt, count: c.messages.length });
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getConversation(key: string, id: string) {
  return decode(await readFile(fileFor(key, id)).catch(() => Buffer.alloc(0)));
}

export async function saveConversation(key: string, c: Conversation) {
  const file = fileFor(key, c.id);
  const clean: Conversation = {
    id: c.id,
    title: c.title.replace(/\s+/g, " ").trim().slice(0, 80) || "Conversation",
    createdAt: c.createdAt,
    updatedAt: new Date().toISOString(),
    messages: c.messages.filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.text === "string").map((m) => ({ role: m.role, text: m.text })),
  };
  const data = encode(clean);
  if (data.length > MAX_BYTES) throw new Error("conversation_too_large");
  await mkdir(dirFor(key), { recursive: true });
  await writeFile(file, data);
  const list = await listConversations(key);
  for (const old of list.slice(MAX_PER_KEY)) await rm(fileFor(key, old.id), { force: true });
  return { ok: true };
}

export async function deleteConversation(key: string, id: string) {
  await rm(fileFor(key, id), { force: true });
  return { ok: true };
}

export async function clearConversations() {
  await rm(root(), { recursive: true, force: true });
  return { ok: true };
}
