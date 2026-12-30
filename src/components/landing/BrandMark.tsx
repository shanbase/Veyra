import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * The Veyra stencil-V mark. Rendered inline (instead of an <img>) so it stays
 * crisp at every size and can pick up the surrounding surface gradients.
 * The horizontal cut is a mask, so the tile gradient shows through it the same
 * way it does on the favicon.
 */
export function BrandMark({ className }: { className?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const cutId = `${id}-cut`;
  const vId = `${id}-v`;

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[26%]",
        "bg-gradient-to-br from-zinc-700 via-zinc-900 to-black",
        "shadow-[inset_0_1px_0_0_rgba(255,255,255,0.16),0_12px_32px_-14px_rgba(0,0,0,0.95)]",
        "ring-1 ring-inset ring-white/15",
        className,
      )}
    >
      <svg viewBox="0 0 32 32" className="h-full w-full" role="img" aria-label="Veyra">
        <defs>
          <linearGradient id={vId} x1="16" y1="4" x2="16" y2="27" gradientUnits="userSpaceOnUse">
            <stop stopColor="#ffffff" />
            <stop offset="1" stopColor="#d4d4d8" />
          </linearGradient>
          <mask id={cutId} maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32">
            <rect width="32" height="32" fill="#ffffff" />
            <rect y="15.125" width="32" height="2.875" fill="#000000" />
          </mask>
        </defs>
        <path
          d="M3.75 4.8125H10.875L16 17l5.125-12.1875H28.25L16 27.1875Z"
          fill={`url(#${vId})`}
          mask={`url(#${cutId})`}
        />
      </svg>
    </span>
  );
}
