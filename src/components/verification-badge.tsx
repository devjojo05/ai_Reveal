import { BadgeCheck, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";

export function VerificationBadge({ level, labels, className }: { level: "auto" | "manual" | null | undefined; labels: { auto: string; manual: string }; className?: string }) {
  if (!level) return null;
  const manual = level === "manual";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium",
        manual ? "border-[#1d4ed8] bg-[#eff6ff] text-[#1d4ed8]" : "border-[#c2410c] bg-[#fff7ed] text-[#c2410c]",
        className,
      )}
      title={manual ? labels.manual : labels.auto}
    >
      {manual ? <BadgeCheck className="size-3.5" aria-hidden /> : <ShieldCheck className="size-3.5" aria-hidden />}
      {manual ? labels.manual : labels.auto}
    </span>
  );
}
