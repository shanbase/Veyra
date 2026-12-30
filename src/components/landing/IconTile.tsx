import type { LucideIcon } from "lucide-react";
import { ICON_ACCENTS, type IconAccent } from "@/components/landing/accents";
import { cn } from "@/lib/utils";

const SIZES = {
  sm: { box: "h-9 w-9 rounded-lg", icon: "h-4 w-4" },
  md: { box: "h-11 w-11 rounded-xl", icon: "h-5 w-5" },
  lg: { box: "h-14 w-14 rounded-2xl", icon: "h-6 w-6" },
} as const;

/**
 * Consistent icon presentation: a glassy tile with a soft colour wash.
 * Used for feature cards, platform cards, and step cards so every icon on the
 * page shares the same geometry, stroke weight, and lighting.
 */
export function IconTile({
  icon: Icon,
  accent = "sky",
  size = "md",
  className,
}: {
  icon: LucideIcon;
  accent?: IconAccent;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const style = ICON_ACCENTS[accent];
  const dims = SIZES[size];

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden border border-white/10",
        "bg-white/[0.04] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.09)]",
        dims.box,
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn("pointer-events-none absolute inset-0 bg-gradient-to-br", style.tile)}
      />
      <Icon aria-hidden="true" strokeWidth={1.75} className={cn("relative", dims.icon, style.icon)} />
    </span>
  );
}
