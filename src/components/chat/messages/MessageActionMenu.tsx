import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Copy,
  Download,
  Flag,
  Forward,
  Hash,
  MessageSquare,
  Pencil,
  Pin,
  Reply,
  SmilePlus,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { firstSavableMedia, type SavableMedia } from "@/lib/media/mediaUrl";
import { computeMenuPosition, type MenuBounds } from "./menuPosition";

// The four quick-react emojis shown at the top of the menu — the most-used
// reactions in the app's emoji set.
export const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮"] as const;

export interface ActionMenuMessage {
  id: string;
  content: string | null;
  sender_id: string | null;
  image_url?: string | null;
  is_pinned?: boolean | null;
  thread_conversation_id?: string | null;
}

export interface MessageActionMenuState {
  x: number;
  y: number;
  message: ActionMenuMessage;
  /** Media actually right-clicked, when the click landed on sent media.
   * Wins over the message's first attachment for the Save item. */
  media?: SavableMedia | null;
}

interface MessageActionMenuProps {
  state: MessageActionMenuState | null;
  isOwn: boolean;
  isSuperAdmin: boolean;
  canPost: boolean;
  /** Show the thread action — only meaningful inside server channels. */
  showThreadAction?: boolean;
  /** Visible area the menu must stay inside (the chat scroll viewport). */
  getBounds?: () => MenuBounds | null;
  onAction: (action: string) => void;
  onClose: () => void;
}

function MenuItem({
  icon: Icon,
  label,
  destructive,
  onClick,
}: {
  icon: typeof Reply;
  label: string;
  destructive?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm outline-none transition-colors",
        "hover:bg-accent focus:bg-accent",
        destructive ? "text-destructive" : "text-popover-foreground",
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );
}

export function MessageActionMenu({
  state,
  isOwn,
  isSuperAdmin,
  canPost,
  showThreadAction,
  getBounds,
  onAction,
  onClose,
}: MessageActionMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  // Open at the cursor like a native context menu: below-right, flipping
  // near the bounds' edges, then clamped (see menuPosition.ts).
  useLayoutEffect(() => {
    if (!state) return;
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const bounds = getBounds?.() ?? {
      left: 0,
      top: 0,
      right: window.innerWidth,
      bottom: window.innerHeight,
    };
    setPos(computeMenuPosition(state.x, state.y, rect.width, rect.height, bounds));
  }, [state, getBounds]);

  useEffect(() => {
    if (!state) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    // Like a native context menu, dismiss when the page moves under it:
    // any scroll (except scrolling the menu's own list) or a resize.
    const onScroll = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", onClose);
    };
  }, [state, onClose]);

  if (!state) return null;

  const canModerate = isOwn || isSuperAdmin;
  // Save only applies to image/GIF/video (and sticker) attachments — the
  // clicked media when right-clicking media itself, else the first one.
  const savableMedia = state.media ?? firstSavableMedia(state.message.image_url);
  const run = (action: string) => {
    onAction(action);
    onClose();
  };

  // Portal to <body>: the chat pane's backdrop-blur makes it a containing
  // block for fixed descendants, which offset viewport (clientX/Y)
  // coordinates by the pane's position — the menu landed far from the
  // cursor. At body level, fixed means the window, as intended.
  return createPortal(
    <>
      <div className="fixed inset-0 z-[60]" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <div
        ref={menuRef}
        role="menu"
        style={{ left: pos.x, top: pos.y }}
        className="fixed z-[61] flex max-h-[min(70vh,calc(100vh-16px))] w-60 flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-xl"
      >
        <div className="shrink-0 overflow-y-auto">
          {/* Quick reactions */}
          <div className="flex items-center justify-center gap-1 px-2 py-2">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                role="menuitem"
                onClick={() => run(`react:${emoji}`)}
                className="flex h-9 w-9 items-center justify-center rounded-md text-xl transition-all hover:scale-110 hover:bg-accent"
              >
                {emoji}
              </button>
            ))}
          </div>
          <div className="mx-2 border-t border-border" />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {savableMedia && (
            <MenuItem icon={Download} label="Save" onClick={() => run("saveMedia")} />
          )}
          {canPost && (
            <MenuItem icon={Reply} label="Reply" onClick={() => run("reply")} />
          )}
          {showThreadAction && (
            <MenuItem
              icon={MessageSquare}
              label={state.message.thread_conversation_id ? "View Thread" : "Create Thread"}
              onClick={() => run("thread")}
            />
          )}
          {isOwn && state.message.content && (
            <MenuItem icon={Pencil} label="Edit Message" onClick={() => run("edit")} />
          )}
          <MenuItem icon={SmilePlus} label="React" onClick={() => run("react")} />
          {canModerate && (
            <MenuItem
              icon={Trash2}
              label={isOwn ? "Delete Message" : "Delete Message (Mod)"}
              destructive
              onClick={() => run("delete")}
            />
          )}
          <MenuItem icon={Forward} label="Forward Message" onClick={() => run("forward")} />
          {state.message.content && (
            <MenuItem icon={Copy} label="Copy Text" onClick={() => run("copyText")} />
          )}
          <MenuItem icon={Hash} label="Copy Message ID" onClick={() => run("copyId")} />
          {canModerate && (
            <MenuItem
              icon={Pin}
              label={state.message.is_pinned ? "Unpin Message" : "Pin Message"}
              onClick={() => run("pin")}
            />
          )}
          {!isOwn && (
            <MenuItem
              icon={Flag}
              label="Report Message"
              destructive
              onClick={() => run("report")}
            />
          )}
        </div>
      </div>
    </>,
    document.body,
  );
}
