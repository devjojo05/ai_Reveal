// Icône de l'app : « A » blanc géométrique sur carré noir (identité noir et blanc du site), PNG 256×256.
// electron-builder la convertit en .ico. Rendu par suréchantillonnage, sans dépendance.
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import path from "node:path";

const N = 256, S = 4; // taille, suréchantillonnage
const segs = [
  [[72, 206], [128, 50]],
  [[184, 206], [128, 50]],
  [[95, 150], [161, 150]],
];
const W = 24; // épaisseur du trait
function inA(x, y) {
  for (const [[x1, y1], [x2, y2]] of segs) {
    const dx = x2 - x1, dy = y2 - y1;
    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
    const px = x1 + t * dx, py = y1 + t * dy;
    if ((x - px) ** 2 + (y - py) ** 2 <= (W / 2) ** 2) return true;
  }
  return false;
}
const raw = Buffer.alloc((N * 4 + 1) * N);
for (let y = 0; y < N; y++) {
  raw[y * (N * 4 + 1)] = 0;
  for (let x = 0; x < N; x++) {
    let cover = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) if (inA(x + (sx + 0.5) / S, y + (sy + 0.5) / S)) cover++;
    const v = Math.round(10 + (245 - 10) * (cover / (S * S)));
    const o = y * (N * 4 + 1) + 1 + x * 4;
    raw[o] = v; raw[o + 1] = v; raw[o + 2] = v; raw[o + 3] = 255;
  }
}
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
writeFileSync(path.join(import.meta.dirname, "..", "build", "icon.png"), png);
console.log("build/icon.png");
