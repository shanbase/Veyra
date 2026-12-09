import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AtSign, Bell, CheckCheck, Loader2, Mail, Megaphone, MessageSquare, UserCheck, UserPlus,
} from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { parseServerDate } from "@/lib/chat/dates";
import { resolveNotificationTarget } from "@/lib/notifications/target";
import { cn } from "@/lib/utils";

interface UserNotification {
  id: string;
  user_id: string;
  actor_id: string | null;
  type: string;
  title: string;
  body: string;
  conversation_id: string | null;
  server_id: string | null;
  channel_id: string | null;
  friend_request_id: string | null;
  message_id: string | null;
  read_at: string | null;
  created_at: string;
}

const OS_TOAST_TYPES = new Set(["friend_request", "friend_accepted", "message_request", "message_request_accepted", "mention"]);

function formatRelative(iso: string): string {
  const date = parseServerDate(iso);
  if (!date) return "";
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return "now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return date.toLocaleDateString();
}

function notificationIcon(type: string) {
  switch (type) {
    case "friend_request": return UserPlus;
    case "friend_accepted": return UserCheck;
    case "message_request":
    case "message_request_accepted": return Mail;
    case "mention": return AtSign;
    case "announcement": return Megaphone;
    default: return MessageSquare;
  }
}

export function NotificationsBell() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState<UserNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const announceRef = useRef(false);

  const load = useCallback(async (announce = false) => {
    if (!user?.id) return;
    const { data } = await supabase
      .from("user_notifications")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(30);
    const rows = (data || []) as UserNotification[];
    setItems(rows);
    setUnreadCount(rows.filter((r) => !r.read_at).length);
    const fresh = rows.filter((r) => !seenIdsRef.current.has(r.id));
    if (announce && fresh.length > 0) {
      const notify = window.veyraDesktop?.showNotification;
      if (notify) {
        for (const row of fresh) {
          if (OS_TOAST_TYPES.has(row.type)) notify(row.title, row.body);
        }
      }
    }
    rows.forEach((r) => seenIdsRef.current.add(r.id));
    const { data: unreadRows } = await supabase
      .from("user_notifications")
      .select("id")
      .eq("user_id", user.id)
      .is("read_at", null)
      .limit(100);
    setUnreadCount((unreadRows || []).length >= 100 ? 100 : (unreadRows || []).length);
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    announceRef.current = false;
    void load(false);
    const ch = supabase
      .channel(`user-notifications:${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "user_notifications", filter: `user_id=eq.${user.id}` },
        () => { void load(true); },
      )
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [user?.id, load]);

  const markRead = async (n: UserNotification) => {
    if (n.read_at) return;
    setItems((prev) => prev.map((r) => (r.id === n.id ? { ...r, read_at: new Date().toISOString() } : r)));
    setUnreadCount((c) => Math.max(0, c - 1));
    await supabase.from("user_notifications").update({ read_at: new Date().toISOString() }).eq("id", n.id);
  };

  const markAllRead = async () => {
    const now = new Date().toISOString();
    setItems((prev) => prev.map((r) => ({ ...r, read_at: r.read_at || now })));
    setUnreadCount(0);
    await supabase.from("user_notifications").update({ read_at: now }).eq("user_id", user!.id).is("read_at", null);
  };

  const openNotification = async (n: UserNotification) => {
    setOpen(false);
    void markRead(n);
    const target = resolveNotificationTarget(n);
    if (target) {
      navigate(target);
      return;
    }
    // friend_accepted: open the DM with the person who accepted.
    if (n.type === "friend_accepted" && n.actor_id) {
      const { data, error } = await (supabase as any).rpc("get_or_create_dm", { _other_user_id: n.actor_id });
      if (!error && data) {
        navigate(`/chat?c=${data}`);
        return;
      }
    }
    navigate("/chat");
  };

  if (!user) return null;

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setLoading(true);
              void load(false).finally(() => setLoading(false));
            }}
            className="group relative flex items-center justify-center w-11 h-11 sm:w-12 sm:h-12 rounded-2xl transition-all duration-200 bg-sidebar-accent/70 text-sidebar-foreground hover:bg-primary hover:text-primary-foreground"
            aria-label="Notifications"
          >
            <Bell className="h-6 w-6" />
            {unreadCount > 0 && (
              <span className="absolute -bottom-0.5 -right-0.5 h-4 min-w-4 px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold flex items-center justify-center">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={8}>Notifications</TooltipContent>
      </Tooltip>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bell className="h-5 w-5" /> Notifications
              {unreadCount > 0 && (
                <span className="ml-1 rounded-full bg-destructive px-2 py-0.5 text-[11px] font-bold text-destructive-foreground">
                  {unreadCount > 99 ? "99+" : unreadCount} unread
                </span>
              )}
            </DialogTitle>
          </DialogHeader>
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">Friend requests, message requests, mentions, and announcements.</p>
            {unreadCount > 0 && (
              <Button type="button" size="sm" variant="ghost" onClick={() => void markAllRead()}>
                <CheckCheck className="h-4 w-4 mr-1" /> Mark all read
              </Button>
            )}
          </div>
          <div className="max-h-[60vh] space-y-1 overflow-y-auto">
            {loading && items.length === 0 ? (
              <div className="flex items-center justify-center py-8 text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center text-muted-foreground">
                <Bell className="h-8 w-8 opacity-50" />
                <p className="text-sm">You&apos;re all caught up.</p>
              </div>
            ) : items.map((n) => {
              const Icon = notificationIcon(n.type);
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => void openNotification(n)}
                  className={cn(
                    "flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-sidebar-accent/60",
                    !n.read_at && "bg-sidebar-accent/40",
                  )}
                >
                  <span className={cn(
                    "flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full",
                    n.type === "mention" ? "bg-destructive/15 text-destructive" : "bg-primary/15 text-primary",
                  )}>
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{n.title}</span>
                    <span className="block truncate text-sm text-muted-foreground">{n.body}</span>
                  </span>
                  <span className="flex flex-shrink-0 items-center gap-1.5 pt-1 text-[11px] text-muted-foreground">
                    {!n.read_at && <span className="h-2 w-2 rounded-full bg-destructive" />}
                    {formatRelative(n.created_at)}
                  </span>
                </button>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
