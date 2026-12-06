import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import type { SaveableMediaKind } from "@/lib/media/downloadMedia";

export interface MediaSaveMenuState {
  x: number;
  y: number;
  url: string;
  kind: SaveableMediaKind;
}

interface MediaSaveMenuProps {
  state: MediaSaveMenuState | null;
  /** Visible area the menu must stay inside (the chat scroll viewport). */
  getBounds?: () => { left: number; top: number; right: number; bottom: number } | null;
  onSave: (state: MediaSaveMenuState) => void;
  onClose: () => void;
}

/**
 * Right-click menu for chat images/videos/GIFs. The message row suppresses
 * the browser's native context menu (it opens the message action menu
 * instead), so media gets its own small menu with the one action users
 * reach for there: Save (download the file).
 */
export function MediaSaveMenu({ state, getBounds, onSave, onClose }: MediaSaveMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  // Clamp into the chat viewport like the message action menu: prefer
  // below-right of the pointer, flip on overflow, hard-clamp last.
  useLayoutEffect(() => {
    if (!state) return;
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const bounds = getBounds?.() ?? null;
    const minX = bounds ? bounds.left + 8 : 8;
    const minY = bounds ? bounds.top + 8 : 8;
    const boundRight = bounds ? bounds.right - 8 : window.innerWidth - 8;
    const boundBottom = bounds ? bounds.bottom - 8 : window.innerHeight - 8;

    let x = state.x;
    let y = state.y;
    if (x + rect.width > boundRight) x = state.x - rect.width;
    if (y + rect.height > boundBottom) y = state.y - rect.height;
    x = Math.min(Math.max(x, minX), Math.max(minX, boundRight - rect.width));
    y = Math.min(Math.max(y, minY), Math.max(minY, boundBottom - rect.height));
    setPos({ x, y });
  }, [state, getBounds]);

  useEffect(() => {
    if (!state) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state, onClose]);

  if (!state) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-[60]"
        onClick={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <div
        ref={menuRef}
        role="menu"
        style={{ left: pos.x, top: pos.y }}
        className="fixed z-[61] w-44 overflow-hidden rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl"
      >
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onSave(state);
            onClose();
          }}
          className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent focus:bg-accent"
        >
          <Download className="h-4 w-4 shrink-0" />
          <span className="truncate">Save</span>
        </button>
      </div>
    </>
  );
}
