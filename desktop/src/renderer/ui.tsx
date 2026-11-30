import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { Award, BadgeCheck, ShieldCheck } from "lucide-react";
import { t } from "./i18n";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Button({ variant = "primary", size = "md", className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "outline" | "ghost" | "danger"; size?: "sm" | "md" }) {
  return (
    <button
      {...p}
      className={cx(
        "inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium transition disabled:cursor-not-allowed disabled:opacity-40",
        size === "sm" ? "h-8 px-3 text-xs" : "h-10 px-4 text-sm",
        variant === "primary" && "border border-foreground bg-foreground text-background hover:-translate-x-px hover:-translate-y-px hover:shadow-[3px_3px_0_var(--shadow)]",
        variant === "outline" && "border border-foreground hover:bg-muted",
        variant === "ghost" && "hover:bg-muted",
        variant === "danger" && "border-2 border-foreground hover:bg-foreground hover:text-background",
        className,
      )}
    />
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("border border-foreground bg-background", className)}>{children}</div>;
}

export function Badge({ tone = "default", children }: { tone?: "default" | "solid" | "dashed" | "strong"; children: ReactNode }) {
  return (
    <span
      className={cx(
        "inline-flex h-6 items-center gap-1 whitespace-nowrap px-2 text-xs",
        tone === "default" && "border border-line-soft bg-muted",
        tone === "solid" && "border border-foreground bg-foreground text-background",
        tone === "dashed" && "border border-dashed border-foreground",
        tone === "strong" && "border-2 border-foreground font-semibold",
      )}
    >
      {children}
    </span>
  );
}

export function Alert({ tone = "info", children }: { tone?: "info" | "success" | "warning" | "danger"; children: ReactNode }) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cx(
        "px-4 py-3 text-sm leading-relaxed",
        tone === "info" && "border border-line-soft bg-muted",
        tone === "success" && "border border-foreground",
        tone === "warning" && "border border-dashed border-foreground",
        tone === "danger" && "border-2 border-foreground font-medium",
      )}
    >
      {children}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

const control = "border border-foreground bg-background px-3 text-sm placeholder:text-muted-foreground focus:outline-2 focus:outline-offset-1 focus:outline-foreground";
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(control, "h-10", className)} />;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(control, "min-h-24 py-2 leading-relaxed", className)} />;
export const Select = ({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(control, "h-10", className)} />;

export function Progress({ value, label }: { value: number; label?: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(value * 100)));
  return (
    <div className="flex flex-col gap-1">
      <div className="h-2 w-full border border-foreground" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full bg-foreground transition-[width]" style={{ width: `${pct}%` }} />
      </div>
      {label && <span className="text-xs tabular-nums text-muted-foreground">{label}</span>}
    </div>
  );
}

export function PageTitle({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="border border-dashed border-line-soft px-6 py-12 text-center text-sm text-muted-foreground">{children}</div>;
}

export function Logo({ src, name, size = 48 }: { src: string | null; name: string; size?: number }) {
  return src ? (
    <img src={src} alt="" width={size} height={size} className="shrink-0 border border-foreground object-cover" style={{ width: size, height: size }} />
  ) : (
    <span className="flex shrink-0 items-center justify-center bg-foreground font-semibold text-background" style={{ width: size, height: size, fontSize: size / 2.6 }}>
      {name.slice(0, 2).toUpperCase()}
    </span>
  );
}

export function VerificationBadge({ level }: { level: "auto" | "manual" | null | undefined }) {
  if (!level) return null;
  const manual = level === "manual";
  return (
    <span
      className={cx("inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-full border px-2 text-xs font-medium", manual ? "border-[#1d4ed8] bg-[#eff6ff] text-[#1d4ed8]" : "border-[#c2410c] bg-[#fff7ed] text-[#c2410c]")}
      title={manual ? t("Contrôlée automatiquement puis examinée par l'équipe", "Checked automatically, then reviewed by the team") : t("Contrôlée automatiquement : modèle chargé et testé, code exécuté sans réseau, contenu et licence relus", "Checked automatically: model loaded and tested, code run offline, content and licence reviewed")}
    >
      {manual ? <BadgeCheck className="size-3.5" aria-hidden /> : <ShieldCheck className="size-3.5" aria-hidden />}
      {manual ? t("Vérifiée par l'équipe", "Verified by the team") : t("Vérifiée automatiquement", "Verified automatically")}
    </span>
  );
}

export function FounderBadge() {
  return (
    <span className="inline-flex h-6 items-center gap-1 whitespace-nowrap border border-foreground px-2 text-xs font-medium" title={t("Parmi les premiers créateurs d'ai_Reveal", "Among ai_Reveal's first creators")}>
      <Award className="size-3" aria-hidden /> {t("Créateur fondateur", "Founding creator")}
    </span>
  );
}
