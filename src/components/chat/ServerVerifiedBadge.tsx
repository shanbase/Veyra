import { BadgeCheck } from "lucide-react";
import { cn } from "@/lib/utils";

/** Blue verified check shown next to a verified server's name. */
export function ServerVerifiedBadge({ className }: { className?: string }) {
  return (
    <BadgeCheck
      className={cn("h-4 w-4 flex-shrink-0 fill-sky-500 text-white", className)}
      aria-label="Verified server"
      role="img"
    />
  );
}
