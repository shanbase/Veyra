export type IconAccent =
  | "rose"
  | "fuchsia"
  | "violet"
  | "indigo"
  | "sky"
  | "cyan"
  | "teal"
  | "emerald"
  | "amber"
  | "orange";

type AccentStyle = {
  /** Gradient wash inside the icon tile. */
  tile: string;
  /** Icon stroke colour. */
  icon: string;
  /** Blurred halo used by cards that host the icon on hover. */
  glow: string;
};

/** Shared accent palette so every icon on the landing page is lit the same way. */
export const ICON_ACCENTS: Record<IconAccent, AccentStyle> = {
  rose: { tile: "from-rose-400/30 to-rose-500/5", icon: "text-rose-200", glow: "bg-rose-400/25" },
  fuchsia: { tile: "from-fuchsia-400/30 to-fuchsia-500/5", icon: "text-fuchsia-200", glow: "bg-fuchsia-400/25" },
  violet: { tile: "from-violet-400/30 to-violet-500/5", icon: "text-violet-200", glow: "bg-violet-400/25" },
  indigo: { tile: "from-indigo-400/30 to-indigo-500/5", icon: "text-indigo-200", glow: "bg-indigo-400/25" },
  sky: { tile: "from-sky-400/30 to-sky-500/5", icon: "text-sky-200", glow: "bg-sky-400/25" },
  cyan: { tile: "from-cyan-400/30 to-cyan-500/5", icon: "text-cyan-200", glow: "bg-cyan-400/25" },
  teal: { tile: "from-teal-400/30 to-teal-500/5", icon: "text-teal-200", glow: "bg-teal-400/25" },
  emerald: { tile: "from-emerald-400/30 to-emerald-500/5", icon: "text-emerald-200", glow: "bg-emerald-400/25" },
  amber: { tile: "from-amber-300/30 to-amber-500/5", icon: "text-amber-200", glow: "bg-amber-300/25" },
  orange: { tile: "from-orange-400/30 to-orange-500/5", icon: "text-orange-200", glow: "bg-orange-400/25" },
};

export const accentGlow = Object.fromEntries(
  Object.entries(ICON_ACCENTS).map(([key, style]) => [key, style.glow]),
) as Record<IconAccent, string>;
