import { Gauge } from "lucide-react";
import type { AppInfo } from "../shared/ipc";
import { t } from "./i18n";

export type Fit = "gpu" | "cpu" | "tight" | "too_big";
export interface Need { sizeBytes: number; minRamGb: number | null; minVramGb: number | null }

export function fitOf(n: Need, info: AppInfo): Fit {
  const sizeGb = n.sizeBytes / 2 ** 30;
  const vram = info.gpu && info.gpu.backend !== "cpu" ? info.gpu.vramGb : null;
  if (vram && (n.minVramGb ?? sizeGb * 1.15) <= vram * 0.9) return "gpu";
  const ram = n.minRamGb ?? sizeGb * 1.3;
  if (ram <= info.ramGb * 0.6) return "cpu";
  if (ram <= info.ramGb * 0.9) return "tight";
  return "too_big";
}

const RANK: Record<Fit, number> = { gpu: 0, cpu: 1, tight: 2, too_big: 3 };

export function bestFit(needs: Need[], info: AppInfo): Fit | null {
  if (!needs.length) return null;
  return needs.map((n) => fitOf(n, info)).sort((a, b) => RANK[a] - RANK[b])[0]!;
}

export function fitText(f: Fit): { short: string; long: string } {
  switch (f) {
    case "gpu":
      return { short: t("Rapide sur ce PC", "Fast on this PC"), long: t("Tourne sur votre carte graphique : réponses rapides.", "Runs on your graphics card: quick answers.") };
    case "cpu":
      return { short: t("Tourne sur ce PC", "Runs on this PC"), long: t("Tourne sur le processeur : ça marche, un peu plus lentement.", "Runs on the processor: it works, a bit more slowly.") };
    case "tight":
      return { short: t("Juste pour ce PC", "Tight for this PC"), long: t("Il prend presque toute la mémoire : fermez les autres applications avant de l'utiliser.", "It uses almost all the memory: close other apps before using it.") };
    default:
      return { short: t("Trop lourd pour ce PC", "Too heavy for this PC"), long: t("Il demande plus de mémoire que ce PC n'en a.", "It needs more memory than this PC has.") };
  }
}

export function FitBadge({ fit }: { fit: Fit | null }) {
  if (!fit) return null;
  const tone = fit === "gpu" ? "border-foreground bg-foreground text-background" : fit === "too_big" ? "border-2 border-foreground font-semibold" : fit === "tight" ? "border border-dashed border-foreground" : "border border-foreground";
  return (
    <span className={`inline-flex h-6 items-center gap-1 whitespace-nowrap px-2 text-xs ${tone}`}>
      <Gauge className="size-3" aria-hidden /> {fitText(fit).short}
    </span>
  );
}
