import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import type { BadgeDef } from "@/lib/chat/badges";

interface BadgeBarProps {
  badges: BadgeDef[];
  className?: string;
  maxVisible?: number;
}

export function BadgeBar({ badges, className, maxVisible = 6 }: BadgeBarProps) {
  const [hoveredBadge, setHoveredBadge] = useState<{ badge: BadgeDef; rect: DOMRect } | null>(null);
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const getTooltipPosition = (rect: DOMRect) => {
    const tooltipWidth = 200;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const centerX = rect.left + rect.width / 2;
    const tooltipHeight = 40;

    let left = centerX - tooltipWidth / 2;
    let arrowLeft = centerX - left;

    if (left < 8) {
      left = 8;
      arrowLeft = centerX - left;
    } else if (left + tooltipWidth > viewportWidth - 8) {
      left = viewportWidth - tooltipWidth - 8;
      arrowLeft = centerX - left;
    }

    arrowLeft = Math.max(12, Math.min(arrowLeft, tooltipWidth - 12));

    let top = rect.top - tooltipHeight - 8;
    let arrowTop: "bottom-full" | "top-full" = "bottom-full";
    if (top < 8) {
      top = rect.bottom + 8;
      arrowTop = "top-full";
    }

    return { left, top, arrowLeft, arrowTop };
  };

  useEffect(() => {
    if (!hoveredBadge) return;
    const handleScroll = () => setHoveredBadge(null);
    const handleResize = () => setHoveredBadge(null);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleResize);
    };
  }, [hoveredBadge]);

  if (badges.length === 0) return null;

  const visibleBadges = badges.slice(0, maxVisible);
  const remainingCount = badges.length - maxVisible;

  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      {visibleBadges.map((badge) => {
        const Icon = badge.icon;
        const isHovered = hoveredBadge?.badge.id === badge.id;
        return (
          <div key={badge.id} className="relative">
            <button
              type="button"
              ref={(el) => {
                buttonRefs.current[badge.id] = el;
              }}
              className={cn(
                "inline-flex items-center justify-center transition-all",
                badge.className,
                "hover:scale-110 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-current rounded-full",
              )}
              onMouseEnter={() => {
                const el = buttonRefs.current[badge.id];
                if (el) {
                  setHoveredBadge({ badge, rect: el.getBoundingClientRect() });
                }
              }}
              onMouseLeave={() => setHoveredBadge(null)}
              onFocus={() => {
                const el = buttonRefs.current[badge.id];
                if (el) {
                  setHoveredBadge({ badge, rect: el.getBoundingClientRect() });
                }
              }}
              onBlur={() => setHoveredBadge(null)}
              aria-label={badge.description}
            >
              <Icon className="h-5 w-5" />
            </button>
          </div>
        );
      })}
      {remainingCount > 0 && (
        <span className="text-xs text-muted-foreground ml-1">
          +{remainingCount}
        </span>
      )}
      {hoveredBadge && createPortal(
        <div
          className="fixed z-[100] pointer-events-none"
          style={{
            left: getTooltipPosition(hoveredBadge.rect).left,
            top: getTooltipPosition(hoveredBadge.rect).top,
          }}
        >
          <div className="bg-popover text-popover-foreground text-xs font-medium pl-2 pr-2.5 py-1.5 rounded-lg shadow-lg border whitespace-nowrap relative flex items-center gap-1.5">
            <span className={cn("inline-flex", hoveredBadge.badge.className)}>
              {(() => { const TipIcon = hoveredBadge.badge.icon; return <TipIcon className="h-4 w-4" />; })()}
            </span>
            {hoveredBadge.badge.description}
            <div
              className={cn(
                "absolute border-4 border-transparent",
                getTooltipPosition(hoveredBadge.rect).arrowTop === "bottom-full" ? "bottom-full border-b-popover" : "top-full border-t-popover"
              )}
              style={{
                left: getTooltipPosition(hoveredBadge.rect).arrowLeft,
                transform: "translateX(-50%)",
              }}
            />
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
