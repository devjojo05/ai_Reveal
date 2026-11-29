"use client";

import { useEffect, useRef, useState } from "react";

export interface Point {
  date: string;
  /** Valeur pour la géométrie uniquement (unités majeures) ; l'affichage utilise `label`. */
  value: number;
  label: string;
  sales: number;
}

const H = 220;
const PAD = { top: 20, right: 8, bottom: 26, left: 48 };

/** Graduations « propres » (1, 2, 5 × 10^n). */
function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const top = Math.ceil(max / step) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
}

const compact = (n: number) => (n >= 10_000 ? new Intl.NumberFormat(undefined, { notation: "compact" }).format(n) : new Intl.NumberFormat().format(n));

/** Colonne à haut arrondi (4 px), base carrée posée sur l'axe. */
function columnPath(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

/**
 * Chiffre d'affaires quotidien : une seule série (pas de légende : le titre la
 * nomme), info-bulle au survol et au clavier, tableau des données disponible.
 */
export function RevenueChart({ data, title, tableLabel, salesLabel }: { data: Point[]; title: string; tableLabel: string; salesLabel: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.floor(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const max = Math.max(0, ...data.map((d) => d.value));
  const ticks = niceTicks(max);
  const top = ticks.at(-1) || 1;
  const plotW = width - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / Math.max(1, data.length);
  const barW = Math.max(1, Math.min(24, slot - 2));
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const maxIndex = data.findIndex((d) => d.value === max && max > 0);
  const labelEvery = Math.ceil(data.length / Math.max(1, Math.floor(plotW / 64)));
  const h = hover != null ? data[hover] : null;

  return (
    <figure ref={ref} className="relative">
      <figcaption className="mb-3 text-sm font-medium">{title}</figcaption>
      <svg width={width} height={H} role="img" aria-label={title} className="block overflow-visible">
        {ticks.map((tk) => (
          <g key={tk}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(tk)} y2={y(tk)} stroke="var(--border)" strokeWidth={1} />
            <text x={PAD.left - 8} y={y(tk)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">{compact(tk)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = PAD.left + i * slot + (slot - barW) / 2;
          const bh = Math.max(0, y(0) - y(d.value));
          return (
            <g key={d.date}>
              {/* Zone de survol plus large que la colonne. */}
              <rect
                x={PAD.left + i * slot}
                y={PAD.top}
                width={slot}
                height={plotH}
                fill="transparent"
                tabIndex={0}
                aria-label={`${d.date} : ${d.label}`}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              />
              {bh > 0 && <path d={columnPath(x, y(d.value), barW, bh)} fill="var(--primary)" opacity={hover == null || hover === i ? 1 : 0.45} pointerEvents="none" />}
              {i % labelEvery === 0 && (
                <text x={PAD.left + i * slot + slot / 2} y={H - 8} textAnchor="middle" className="fill-muted-foreground text-[11px] tabular-nums">{d.date.slice(5)}</text>
              )}
              {i === maxIndex && hover == null && (
                <text x={x + barW / 2} y={y(d.value) - 6} textAnchor="middle" className="fill-foreground text-[11px] font-medium tabular-nums">{d.label}</text>
              )}
            </g>
          );
        })}
        <line x1={PAD.left} x2={width - PAD.right} y1={y(0)} y2={y(0)} stroke="var(--muted-foreground)" strokeOpacity={0.4} strokeWidth={1} />
      </svg>
      {h && hover != null && (
        <div
          role="status"
          className="pointer-events-none absolute z-10 rounded-md border bg-card px-3 py-2 text-xs shadow-lg"
          style={{ left: Math.min(width - 150, Math.max(0, PAD.left + hover * slot + slot / 2 - 70)), top: 28 }}
        >
          <p className="text-muted-foreground">{h.date}</p>
          <p className="font-semibold tabular-nums">{h.label}</p>
          <p className="text-muted-foreground tabular-nums">{salesLabel} : {h.sales}</p>
        </div>
      )}
      <details className="mt-3 text-xs">
        <summary className="cursor-pointer text-muted-foreground">{tableLabel}</summary>
        <table className="mt-2 w-full max-w-sm text-left tabular-nums">
          <tbody>
            {data.filter((d) => d.sales > 0).map((d) => (
              <tr key={d.date} className="border-b last:border-0">
                <td className="py-1 text-muted-foreground">{d.date}</td>
                <td className="py-1 text-right">{d.label}</td>
                <td className="py-1 text-right text-muted-foreground">{d.sales}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
