/**
 * Sortie du terminal : noir et blanc, sobre. Gras et atténué seulement si le
 * terminal le permet (désactivable avec NO_COLOR).
 */
const ansi = process.stdout.isTTY && !process.env.NO_COLOR;
const wrap = (code: string, end: string) => (s: string) => (ansi ? `\x1b[${code}m${s}\x1b[${end}m` : s);

export const bold = wrap("1", "22");
export const dim = wrap("2", "22");
export const underline = wrap("4", "24");

export function line(s = "") {
  process.stdout.write(`${s}\n`);
}

export function ok(s: string) {
  line(`${bold("✓")} ${s}`);
}

export function step(s: string) {
  line(`${dim("→")} ${s}`);
}

export function warn(s: string) {
  process.stderr.write(`${bold("!")} ${s}\n`);
}

export function title(s: string) {
  line();
  line(bold(s));
}

/** Tableau à colonnes alignées. */
export function table(head: string[], rows: (string | number | null | undefined)[][]) {
  const cells = [head, ...rows.map((r) => r.map((c) => (c == null ? "—" : String(c))))];
  const widths = head.map((_, i) => Math.max(...cells.map((r) => (r[i] ?? "").length)));
  const fmt = (r: string[]) => r.map((c, i) => c.padEnd(widths[i]!)).join("  ").trimEnd();
  line(bold(fmt(cells[0]!)));
  for (const r of cells.slice(1)) line(fmt(r));
}

export function kv(pairs: [string, string | number | null | undefined][]) {
  const w = Math.max(...pairs.map(([k]) => k.length));
  for (const [k, v] of pairs) line(`${dim(k.padEnd(w))}  ${v == null || v === "" ? "—" : v}`);
}
