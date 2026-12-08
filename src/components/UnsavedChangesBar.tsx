import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Discord-style floating save bar: appears whenever a settings form has
 * unsaved changes, with Reset + Save Changes actions pinned to the bottom.
 * Offset accounts for the 240px (w-60) settings sidebar on sm+ screens.
 */
export function UnsavedChangesBar({
  visible,
  saving,
  onReset,
  onSave,
  className,
}: {
  visible: boolean;
  saving?: boolean;
  onReset: () => void;
  onSave: () => void;
  className?: string;
}) {
  if (!visible) return null;
  return (
    <div
      className={cn(
        "fixed bottom-4 left-1/2 z-40 w-[min(92vw,560px)] -translate-x-1/2 sm:left-[calc(50%+7.5rem)]",
        className,
      )}
    >
      <div className="flex items-center gap-3 rounded-xl border border-border bg-popover px-4 py-3 shadow-2xl animate-in fade-in slide-in-from-bottom-2 duration-200">
        <p className="flex-1 text-sm font-medium">Careful — you have unsaved changes!</p>
        <Button type="button" variant="ghost" size="sm" onClick={onReset} disabled={saving}>
          Reset
        </Button>
        <Button
          type="button"
          size="sm"
          className="bg-emerald-600 text-white hover:bg-emerald-500"
          onClick={onSave}
          disabled={saving}
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save Changes"}
        </Button>
      </div>
    </div>
  );
}
