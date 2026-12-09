import { ServerTagIcon, isKnownTagIcon } from "@/components/chat/ServerTagIcon";

interface ServerTagPillProps {
  badge?: string | null;
  name?: string | null;
  color?: string | null;
  className?: string;
}

/** Small `[badge] TAG` pill shown next to a member's name (free for all servers). */
export function ServerTagPill({ badge, name, color, className }: ServerTagPillProps) {
  if (!name) return null;
  return (
    <span
      title={`Server tag ${name}`}
      className={`inline-flex max-w-[140px] flex-shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold leading-tight shadow-sm ${
        color ? "" : "bg-muted/70 text-muted-foreground"
      } ${className ?? ""}`}
      style={
        color
          ? {
              color,
              backgroundColor: `color-mix(in srgb, ${color} 18%, transparent)`,
              border: `1px solid color-mix(in srgb, ${color} 38%, transparent)`,
            }
          : undefined
      }
    >
      {badge &&
        (isKnownTagIcon(badge) ? (
          <ServerTagIcon icon={badge} className="h-3.5 w-3.5 flex-shrink-0" />
        ) : (
          <span className="flex-shrink-0 leading-none">{badge}</span>
        ))}
      <span className="truncate tracking-wide">{name}</span>
    </span>
  );
}
