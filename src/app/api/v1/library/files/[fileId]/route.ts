import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { apiError, authed } from "@/server/http";
import { fileForDownload } from "@/server/packages/library";

/**
 * GET /api/v1/library/files/:fileId — fichier chiffré d'un paquet (acheteur ou créateur).
 * Reprise des téléchargements avec l'en-tête Range. Fichier hébergé par le développeur : redirection.
 */
export const GET = authed({ apiKeyScope: "library" }, async ({ user, params, req }) => {
  const f = await fileForDownload(user.id, params.fileId!);
  if (f.redirect) return NextResponse.redirect(f.redirect, 302);
  if (!f.path || f.size === undefined) return apiError("file_not_found", 404);
  const size = f.size;
  const range = req.headers.get("range");
  let start = 0n;
  let end = size - 1n;
  if (range) {
    const m = range.match(/^bytes=(\d+)-(\d*)$/);
    if (!m) return apiError("range_invalid", 416);
    start = BigInt(m[1]!);
    end = m[2] ? BigInt(m[2]) : end;
    if (start > end || end >= size) return new NextResponse(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
  }
  const stream = Readable.toWeb(createReadStream(f.path, { start: Number(start), end: Number(end) })) as ReadableStream<Uint8Array>;
  return new NextResponse(stream, {
    status: range ? 206 : 200,
    headers: {
      "content-type": "application/octet-stream",
      "content-length": (end - start + 1n).toString(),
      "accept-ranges": "bytes",
      ...(range ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
      "cache-control": "private, no-store",
    },
  });
});
