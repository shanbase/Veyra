import { useState } from "react";
import { cn } from "@/lib/utils";
import type { BadgeDef } from "@/lib/chat/badges";

interface BadgeBarProps {
  badges: BadgeDef[];
  className?: string;
  maxVisible?: number;
}

export function BadgeBar({ badges, className, maxVisible = 6 }: BadgeBarProps) {
  const [hoveredBadge, setHoveredBadge] = useState<string | null>(null);

  if (badges.length === 0) return null;

  const visibleBadges = badges.slice(0, maxVisible);
  const remainingCount = badges.length - maxVisible;

  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      {visibleBadges.map((badge, index) => {
        const Icon = badge.icon;
        const isHovered = hoveredBadge === badge.id;
        const isNearEnd = index >= visibleBadges.length - 2;
        return (
          <div key={badge.id} className="relative">
            <button
              type="button"
              className={cn(
                "inline-flex items-center justify-center transition-all",
                badge.className,
                "hover:scale-110 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-current rounded-full",
              )}
              onMouseEnter={() => setHoveredBadge(badge.id)}
              onMouseLeave={() => setHoveredBadge(null)}
              onFocus={() => setHoveredBadge(badge.id)}
              onBlur={() => setHoveredBadge(null)}
              aria-label={badge.description}
            >
              <Icon className="h-5 w-5" />
            </button>
            {isHovered && (
              <div
                className={cn(
                  "absolute bottom-full mb-2 z-50 pointer-events-none",
                  isNearEnd ? "right-0" : "left-1/2 -translate-x-1/2",
                )}
              >
                <div className="bg-popover text-popover-foreground text-xs font-medium px-2.5 py-1.5 rounded-md shadow-md border whitespace-nowrap">
                  {badge.description}
                  <div
                    className={cn(
                      "absolute top-full border-4 border-transparent border-t-popover",
                      isNearEnd ? "right-2" : "left-1/2 -translate-x-1/2",
                    )}
                  />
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
