import Link from "next/link";
import { brand } from "@/config/brand";

export function Logo() {
  return (
    <Link href="/" className="group flex items-center gap-2.5 font-semibold tracking-tight">
      <img src="/logo.png" alt="" width={32} height={32} className="size-8 dark:invert" />
      <span className="text-[15px]">{brand.name}</span>
    </Link>
  );
}
