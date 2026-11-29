import { ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Badge de vérification d'une IA publiée — seules couleurs de l'interface, toujours accompagnées d'un texte :
 *  - orange : validée par la vérification automatique (pas encore examinée par l'équipe) ;
 *  - vert : vérifiée en plus manuellement par l'équipe.
 */
export function VerificationBadge({ level, labels, className }: { level: "auto" | "manual" | null | undefined; labels: { auto: string; manual: string }; className?: string }) {
  if (!level) return null;
  const manual = level === "manual";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium",
        manual ? "border-[#15803d] bg-[#f0fdf4] text-[#15803d]" : "border-[#c2410c] bg-[#fff7ed] text-[#c2410c]",
        className,
      )}
      title={manual ? labels.manual : labels.auto}
    >
      <ShieldCheck className="size-3.5" aria-hidden />
      {manual ? labels.manual : labels.auto}
    </span>
  );
}
