import { useState } from "react";
import { cn } from "@/lib/utils";
import type { BadgeDef } from "@/lib/chat/badges";

interface BadgeBarProps {
  badges: BadgeDef[];
  className?: string;
  maxVisible?: number;
}

export function BadgeBar({ badges, className, maxVisible = 6 }: BadgeBarProps) {
  const [hoveredBadge, setHoveredBadge] = useState<{ badge: BadgeDef; rect: DOMRect } | null>(null);

  if (badges.length === 0) return null;

  const visibleBadges = badges.slice(0, maxVisible);
  const remainingCount = badges.length - maxVisible;

  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      {visibleBadges.map((badge, index) => {
        const Icon = badge.icon;
        const isHovered = hoveredBadge?.badge.id === badge.id;
        return (
          <div key={badge.id} className="relative">
            <button
              type="button"
              ref={(el) => {
                if (isHovered && el) {
                  const rect = el.getBoundingClientRect();
                  setHoveredBadge((prev) => prev?.badge.id === badge.id ? { ...prev, rect } : null);
                }
              }}
              className={cn(
                "inline-flex items-center justify-center transition-all",
                badge.className,
                "hover:scale-110 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-current rounded-full",
              )}
              onMouseEnter={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setHoveredBadge({ badge, rect });
              }}
              onMouseLeave={() => setHoveredBadge(null)}
              onFocus={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setHoveredBadge({ badge, rect });
              }}
              onBlur={() => setHoveredBadge(null)}
              aria-label={badge.description}
            >
              <Icon className="h-5 w-5" />
            </button>
            {isHovered && hoveredBadge && (
              <div
                className="fixed z-[100] pointer-events-none"
                style={{
                  left: hoveredBadge.rect.left + hoveredBadge.rect.width / 2,
                  top: hoveredBadge.rect.top - 8,
                  transform: "translateX(-50%)",
                }}
              >
                <div className="bg-popover text-popover-foreground text-xs font-medium px-2.5 py-1.5 rounded-md shadow-md border whitespace-nowrap">
                  {badge.description}
                  <div className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-popover" />
                </div>
              </div>
            )}
          </div>
        );
      })}
      {remainingCount > 0 && (
        <span className="text-xs text-muted-foreground ml-1">
          +{remainingCount}
        </span>
      )}
    </div>
  );
}
