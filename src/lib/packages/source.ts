import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { convertToGguf } from "./convert";

const repo = z.string().regex(/^[\w.-]{1,96}\/[\w.-]{1,96}$/);
const hfFile = z.object({
  path: z.string().max(300).regex(/^[\w.\-/]+$/).refine((p) => !p.split("/").includes(".."), "path_invalid"),
  size: z.number().int().min(0).max(300 * 2 ** 30),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
});

export const fileSourceSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("url"), url: z.string().url().max(2000).refine((u) => u.startsWith("https://") || (process.env.ALLOW_PRIVATE_URLS === "true" && u.startsWith("http://")), "https_required") }).strict(),
  z
    .object({
      type: z.literal("hf-convert"),
      repo,
      revision: z.string().regex(/^[\w.-]{1,96}$/),
      files: z.array(hfFile).min(1).max(30),
      tokenizerRepo: repo.nullable(),
      tokenizerFiles: z.array(hfFile).max(4),
      name: z.string().max(120),
      license: z.string().max(80).nullable(),
      prompt: z.object({ before: z.string().max(200), after: z.string().max(200) }).nullable(),
    })
    .strict(),
]);
export type FileSource = z.infer<typeof fileSourceSchema>;

const UA = { "user-agent": "aimarket-desktop" };
const resolve = (r: string, rev: string, file: string) => `https://huggingface.co/${r}/resolve/${encodeURIComponent(rev)}/${file.split("/").map(encodeURIComponent).join("/")}`;

export function describeSource(s: FileSource): string {
  if (s.type === "hf-convert") return `Hugging Face ${s.repo}`;
  try {
    return new URL(s.url).hostname;
  } catch {
    return "?";
  }
}

async function download(url: string, target: string, expectedSha: string | null, opts: { fetchImpl?: typeof fetch; signal?: AbortSignal; onBytes?: (n: number) => void }) {
  const f = opts.fetchImpl ?? fetch;
  const res = await f(url, { headers: UA, signal: opts.signal, redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`download_failed:${res.status}`);
  const hash = createHash("sha256");
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctrl) {
      hash.update(chunk);
      opts.onBytes?.(chunk.byteLength);
      ctrl.enqueue(chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body.pipeThrough(counter) as never), createWriteStream(`${target}.part`));
  const sha = hash.digest("hex");
  if (expectedSha && sha !== expectedSha) {
    await rm(`${target}.part`, { force: true });
    throw new Error("hash_mismatch");
  }
  await rename(`${target}.part`, target);
  return sha;
}

export async function sha256File(file: string): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) h.update(chunk as Buffer);
  return h.digest("hex");
}

export async function materialize(
  src: FileSource,
  outFile: string,
  opts: { workDir: string; fetchImpl?: typeof fetch; signal?: AbortSignal; onProgress?: (p: { stage: "download" | "convert"; done: number; total: number }) => void },
): Promise<{ size: number; sha256: string }> {
  await mkdir(path.dirname(outFile), { recursive: true });
  if (src.type === "url") {
    let done = 0;
    const sha256 = await download(src.url, outFile, null, { ...opts, onBytes: (n) => opts.onProgress?.({ stage: "download", done: (done += n), total: 0 }) });
    return { size: (await stat(outFile)).size, sha256 };
  }
  const work = path.join(opts.workDir, `src-${createHash("sha256").update(outFile).digest("hex").slice(0, 10)}`);
  await mkdir(work, { recursive: true });
  try {
    const all = [...src.files.map((f) => ({ ...f, repo: src.repo })), ...src.tokenizerFiles.map((f) => ({ ...f, repo: src.tokenizerRepo ?? src.repo }))];
    const total = all.reduce((n, f) => n + f.size, 0);
    let done = 0;
    for (const f of all) {
      await download(resolve(f.repo, src.revision, f.path), path.join(work, path.basename(f.path)), f.sha256, { ...opts, onBytes: (n) => opts.onProgress?.({ stage: "download", done: (done += n), total }) });
    }
    await convertToGguf(work, outFile, { name: src.name, license: src.license, prompt: src.prompt, signal: opts.signal, onProgress: (p) => opts.onProgress?.({ stage: "convert", ...p }) });
    return { size: (await stat(outFile)).size, sha256: await sha256File(outFile) };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
