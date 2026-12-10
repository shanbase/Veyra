import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Hash, Lock, Plus, ChevronDown, ChevronRight, Settings, LogOut, UserPlus,
  Pencil, Trash2, ShieldCheck, Users, Megaphone, MessageSquare, Timer, CheckCheck, Volume2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Loader2, MoreHorizontal, GripVertical } from "lucide-react";
import { ServerVerifiedBadge } from "@/components/chat/ServerVerifiedBadge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import {
  deleteChannel,
  deleteCategory, updateChannel, updateCategory, markCategoryRead, reorderServerLayout,
  createServerInvite, leaveServer, bannerGradientCss, VOICE_USER_LIMIT_OPTIONS, type ServerChannel, type ServerCategory, type ServerDetail, type ServerThread,
} from "@/lib/chat/servers";
import { useSignedChatUrl } from "@/hooks/useSignedChatUrl";
import { useServerBundle } from "@/hooks/useServerBundle";
import { loadServerBundle } from "@/lib/chat/serverCache";
import { hasPerm, PERMISSIONS, permBits } from "@/lib/chat/permissions";
import { InviteDialog } from "./dialogs/InviteDialog";
import { ChannelPermissionsDialog } from "./dialogs/ChannelPermissionsDialog";
import { CreateChannelDialog } from "./dialogs/CreateChannelDialog";
import { CreateCategoryDialog } from "./dialogs/CreateCategoryDialog";

interface ServerSidebarProps {
  serverId: string;
  selectedChannelId: string | null;
  onSelectChannel: (channelId: string) => void;
}

const SLOWMODE_OPTIONS: Array<[number, string]> = [
  [0, "Off"],
  [5, "5 seconds"],
  [15, "15 seconds"],
  [30, "30 seconds"],
  [60, "1 minute"],
  [300, "5 minutes"],
  [600, "10 minutes"],
  [3600, "1 hour"],
  [7200, "2 hours"],
  [21600, "6 hours"],
];

interface LayoutGroup {
  categoryId: string | null;
  channelIds: string[];
}

function ServerBannerImage({ src }: { src: string }) {
  const signed = useSignedChatUrl(src);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { setLoaded(false); }, [signed]);
  return (
    <div className="h-28 w-full overflow-hidden bg-sidebar-accent">
      {signed && (
        <img
          src={signed}
          alt=""
          onLoad={() => setLoaded(true)}
          className={cn(
            "h-full w-full object-cover transition-opacity duration-300",
            loaded ? "opacity-100" : "opacity-0",
          )}
        />
      )}
    </div>
  );
}

export function ServerSidebar({ serverId, selectedChannelId, onSelectChannel }: ServerSidebarProps) {
  const navigate = useNavigate();
  const params = useParams();
  const [searchParams] = useSearchParams();
  const { bundle, refresh: refreshBundle } = useServerBundle(serverId);
  const detail = bundle?.detail ?? null;
  const categories = useMemo(() => bundle?.categories ?? [], [bundle]);
  const channels = useMemo(() => bundle?.channels ?? [], [bundle]);
  const threads = useMemo(() => bundle?.threads ?? [], [bundle]);
  const [draggedChannelId, setDraggedChannelId] = useState<string | null>(null);
  const [draggedCategoryId, setDraggedCategoryId] = useState<string | null>(null);
  const [dragLayout, setDragLayout] = useState<LayoutGroup[] | null>(null);
  const dragLayoutRef = useRef<LayoutGroup[] | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(`veyra:collapsed:${serverId}`);
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  });
  useEffect(() => {
    try {
      const raw = localStorage.getItem(`veyra:collapsed:${serverId}`);
      setCollapsed(raw ? JSON.parse(raw) : {});
    } catch { void 0; }
  }, [serverId]);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [renamingChannel, setRenamingChannel] = useState<ServerChannel | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameTopic, setRenameTopic] = useState("");
  const [renameSlowmode, setRenameSlowmode] = useState("0");
  const [renameAnnouncement, setRenameAnnouncement] = useState(false);
  const [renameKind, setRenameKind] = useState<"text" | "voice">("text");
  const [renameUserLimit, setRenameUserLimit] = useState("0");
  const [renameSaving, setRenameSaving] = useState(false);
  const [permsChannel, setPermsChannel] = useState<ServerChannel | null>(null);
  const [permsCategory, setPermsCategory] = useState<ServerCategory | null>(null);
  const [renamingCategory, setRenamingCategory] = useState<ServerCategory | null>(null);
  const [renameCategoryValue, setRenameCategoryValue] = useState("");
  const [deletingCategory, setDeletingCategory] = useState<ServerCategory | null>(null);
  const [deletingCategoryBusy, setDeletingCategoryBusy] = useState(false);
  const [createChannelOpen, setCreateChannelOpen] = useState(false);
  const [createChannelPreset, setCreateChannelPreset] = useState<string | null>(null);
  const [createCategoryOpen, setCreateCategoryOpen] = useState(false);
  const refreshTimer = useRef<number | null>(null);

  const myBits = permBits(detail?.my_permissions);
  const canManageChannels = detail?.is_owner || hasPerm(myBits, PERMISSIONS.MANAGE_CHANNELS);
  const canInvite = detail?.is_owner || hasPerm(myBits, PERMISSIONS.CREATE_INSTANT_INVITE);
  const canManageServer = detail?.is_owner || hasPerm(myBits, PERMISSIONS.MANAGE_GUILD);
  const canManageRoles = detail?.is_owner || hasPerm(myBits, PERMISSIONS.MANAGE_ROLES);

  const refresh = useCallback(async () => {
    try {
      await refreshBundle();
    } catch (error: any) {
      toast({ title: "Couldn't load server", description: error.message, variant: "destructive" });
      navigate("/chat", { replace: true });
    }
  }, [refreshBundle, navigate]);

  useEffect(() => {
    if (bundle) return;
    let cancelled = false;
    loadServerBundle(serverId).catch(() => {
      if (!cancelled) navigate("/chat", { replace: true });
    });
    return () => { cancelled = true; };
  }, [serverId]);

  useEffect(() => {
    const scheduleRefresh = () => {
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(() => {
        refreshTimer.current = null;
        void refreshBundle().catch(() => {});
      }, 250);
    };
    const ch = supabase
      .channel(`server-sidebar:${serverId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "conversations", filter: `server_id=eq.${serverId}` }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "server_categories", filter: `server_id=eq.${serverId}` }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "server_members", filter: `server_id=eq.${serverId}` }, scheduleRefresh)
      .subscribe();
    return () => {
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
      supabase.removeChannel(ch);
    };
  }, [serverId, refreshBundle]);

  const buildGroups = useCallback((list: ServerChannel[]): LayoutGroup[] => {
    const cats = [...categories].sort((a, b) => a.position - b.position);
    const groups: LayoutGroup[] = cats.map((cat) => ({
      categoryId: cat.id,
      channelIds: list
        .filter((c) => c.category_id === cat.id && c.kind === "channel")
        .sort((a, b) => a.position - b.position)
        .map((c) => c.id),
    }));
    groups.push({
      categoryId: null,
      channelIds: list
        .filter((c) => !c.category_id && c.kind === "channel")
        .sort((a, b) => a.position - b.position)
        .map((c) => c.id),
    });
    return groups;
  }, [categories]);

  const displayChannels = useMemo(() => {
    if (!dragLayout) return channels;
    const pos = new Map<string, { category_id: string | null; position: number }>();
    for (const g of dragLayout) {
      g.channelIds.forEach((id, i) => pos.set(id, { category_id: g.categoryId, position: i }));
    }
    return channels.map((c) => {
      const o = pos.get(c.id);
      return o ? { ...c, category_id: o.category_id, position: o.position } : c;
    });
  }, [channels, dragLayout]);

  const displayCategories = useMemo(() => {
    const sorted = [...categories].sort((a, b) => a.position - b.position);
    if (!dragLayout) return sorted;
    const order = new Map<string, number>();
    dragLayout.forEach((g, i) => {
      if (g.categoryId) order.set(g.categoryId, i);
    });
    return sorted.sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999));
  }, [categories, dragLayout]);

  const setLayoutBoth = (groups: LayoutGroup[] | null) => {
    dragLayoutRef.current = groups;
    setDragLayout(groups);
  };

  const uncategorized = useMemo(
    () => displayChannels.filter((c) => !c.category_id).sort((a, b) => a.position - b.position),
    [displayChannels],
  );
  const byCategory = useMemo(() => {
    const map = new Map<string, ServerChannel[]>();
    for (const c of displayChannels) {
      if (!c.category_id) continue;
      const list = map.get(c.category_id) || [];
      list.push(c);
      map.set(c.category_id, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.position - b.position);
    return map;
  }, [displayChannels]);

  const threadsByParent = useMemo(() => {
    const map = new Map<string, ServerThread[]>();
    for (const t of threads) {
      const list = map.get(t.parent_channel_id) || [];
      list.push(t);
      map.set(t.parent_channel_id, list);
    }
    return map;
  }, [threads]);

  useEffect(() => {
    if (!selectedChannelId) return;
    const active = channels.find((c) => c.id === selectedChannelId)
      || channels.find((c) => c.id === threads.find((t) => t.id === selectedChannelId)?.parent_channel_id);
    if (!active?.category_id) return;
    const catId = active.category_id;
    setCollapsed((prev) => {
      if (!prev[catId]) return prev;
      const next = { ...prev, [catId]: false };
      try { localStorage.setItem(`veyra:collapsed:${serverId}`, JSON.stringify(next)); } catch { void 0; }
      return next;
    });
  }, [selectedChannelId, channels, threads, serverId]);

  const handleDeleteChannel = async (channel: ServerChannel) => {
    try {
      await deleteChannel(channel.id);
      if (selectedChannelId === channel.id) navigate(`/s/${serverId}`, { replace: true });
      await refresh();
    } catch (error: any) {
      toast({ title: "Couldn't delete channel", description: error.message, variant: "destructive" });
    }
  };

  const handleLeave = async () => {
    try {
      await leaveServer(serverId);
      navigate("/chat", { replace: true });
    } catch (error: any) {
      toast({ title: "Couldn't leave server", description: error.message, variant: "destructive" });
    }
  };

  const openEditChannel = (channel: ServerChannel) => {
    setRenamingChannel(channel);
    setRenameValue(channel.name);
    setRenameTopic(channel.topic || "");
    setRenameSlowmode(String(channel.rate_limit_per_user || 0));
    setRenameAnnouncement(!!channel.is_announcement);
    setRenameKind(channel.kind === "voice" ? "voice" : "text");
    setRenameUserLimit(String(channel.user_limit || 0));
  };

  const handleSaveChannelEdit = async () => {
    if (!renamingChannel || renameSaving) return;
    const name = renameValue.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9\-_]/g, "");
    if (!name) return;
    setRenameSaving(true);
    try {
      await updateChannel(renamingChannel.id, {
        name,
        topic: renameKind === "voice" ? null : renameTopic.trim() || null,
        rate_limit_per_user: Number(renameSlowmode || 0),
        is_announcement: renameAnnouncement,
        kind: renameKind === "voice" ? "voice" : "channel",
        user_limit: Number(renameUserLimit || 0),
      });
      setRenamingChannel(null);
      await refresh();
    } catch (err: any) {
      toast({ title: "Couldn't save channel", description: err.message, variant: "destructive" });
    } finally {
      setRenameSaving(false);
    }
  };

  const handleMarkChannelRead = async (channelId: string) => {
    try {
      const { error } = await (supabase as any).rpc("mark_conversation_read", { _conversation_id: channelId });
      if (error) throw error;
      await refresh();
    } catch (error: any) {
      toast({ title: "Couldn't mark channel as read", description: error.message, variant: "destructive" });
    }
  };

  const handleMarkCategoryRead = async (categoryId: string) => {
    try {
      await markCategoryRead(serverId, categoryId);
      await refresh();
    } catch (error: any) {
      toast({ title: "Couldn't mark category as read", description: error.message, variant: "destructive" });
    }
  };

  const moveChannelInGroups = (groups: LayoutGroup[], channelId: string, targetCategoryId: string | null, targetIndex: number): LayoutGroup[] => {
    const next = groups.map((g) => ({ ...g, channelIds: [...g.channelIds] }));
    let fromGroup: LayoutGroup | null = null;
    let fromIndex = -1;
    for (const g of next) {
      const i = g.channelIds.indexOf(channelId);
      if (i >= 0) { fromGroup = g; fromIndex = i; g.channelIds.splice(i, 1); break; }
    }
    if (!fromGroup) return groups;
    let target = next.find((g) => g.categoryId === targetCategoryId) || null;
    if (!target) {
      target = { categoryId: targetCategoryId, channelIds: [] };
      next.push(target);
    }
    let insertAt = targetIndex;
    if (target === fromGroup && fromIndex >= 0 && fromIndex < insertAt) insertAt -= 1;
    insertAt = Math.max(0, Math.min(insertAt, target.channelIds.length));
    target.channelIds.splice(insertAt, 0, channelId);
    return next;
  };

  const persistDragLayout = async (groups: LayoutGroup[] | null) => {
    if (!groups) return;
    setLayoutBoth(null);
    setDraggedChannelId(null);
    setDraggedCategoryId(null);
    try {
      await reorderServerLayout(serverId, {
        categories: groups
          .filter((g) => g.categoryId !== null)
          .map((g) => ({ id: g.categoryId, channels: g.channelIds })),
        uncategorized: groups.find((g) => g.categoryId === null)?.channelIds || [],
      });
      await refresh();
    } catch (error: any) {
      toast({ title: "Couldn't save layout order", description: error.message, variant: "destructive" });
    } finally {
      setLayoutBoth(null);
      setDraggedChannelId(null);
      setDraggedCategoryId(null);
    }
  };

  const handleRowDragOver = (e: React.DragEvent, channel: ServerChannel) => {
    if (channel.kind === "voice") return;
    if (!draggedChannelId || draggedChannelId === channel.id) return;
    e.preventDefault();
    const groups = dragLayoutRef.current || buildGroups(displayChannels);
    const targetGroup = groups.find((g) => g.channelIds.includes(channel.id));
    if (!targetGroup) return;
    const targetIndex = targetGroup.channelIds.indexOf(channel.id);
    const next = moveChannelInGroups(groups, draggedChannelId, targetGroup.categoryId, targetIndex);
    setLayoutBoth(next);
  };

  const handleCategoryDragOver = (e: React.DragEvent, categoryId: string | null) => {
    if (!draggedChannelId) return;
    e.preventDefault();
    const groups = dragLayoutRef.current || buildGroups(displayChannels);
    const target = groups.find((g) => g.categoryId === categoryId);
    const targetIndex = target ? target.channelIds.length : 0;
    const next = moveChannelInGroups(groups, draggedChannelId, categoryId, targetIndex);
    setLayoutBoth(next);
  };

  const moveCategoryInGroups = (groups: LayoutGroup[], categoryId: string, targetIndex: number): LayoutGroup[] => {
    const catGroups = groups
      .filter((g) => g.categoryId !== null)
      .map((g) => ({ ...g, channelIds: [...g.channelIds] }));
    const nullGroup = groups.find((g) => g.categoryId === null) || null;
    const fromIndex = catGroups.findIndex((g) => g.categoryId === categoryId);
    if (fromIndex < 0) return groups;
    const [moved] = catGroups.splice(fromIndex, 1);
    let insertAt = targetIndex;
    if (fromIndex < insertAt) insertAt -= 1;
    insertAt = Math.max(0, Math.min(insertAt, catGroups.length));
    catGroups.splice(insertAt, 0, moved);
    return nullGroup ? [...catGroups, nullGroup] : catGroups;
  };

  const handleCategoryHeaderDragOver = (e: React.DragEvent, categoryId: string) => {
    if (!draggedCategoryId || draggedCategoryId === categoryId) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const after = e.clientY > rect.top + rect.height / 2;
    const groups = dragLayoutRef.current || buildGroups(displayChannels);
    const catIds = groups.filter((g) => g.categoryId).map((g) => g.categoryId as string);
    const targetIndex = catIds.indexOf(categoryId) + (after ? 1 : 0);
    const next = moveCategoryInGroups(groups, draggedCategoryId, targetIndex);
    setLayoutBoth(next);
  };

  const threadRow = (thread: ServerThread) => {
    const activeThread = selectedChannelId === thread.id || searchParams.get("ch") === thread.id;
    const unread = thread.unread_count;
    const mentions = thread.mention_count || 0;
    return (
      <div
        key={thread.id}
        className={cn(
          "group relative flex items-center gap-1.5 rounded-md mx-2 ml-7 px-2 py-1 text-[13px] cursor-pointer transition-colors",
          activeThread ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium" : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-foreground",
        )}
      >
        {unread > 0 && !activeThread && (
          <span className="absolute left-0 top-1/2 h-2 w-1 -translate-y-1/2 rounded-r-full bg-foreground" />
        )}
        <button
          type="button"
          className="flex items-center gap-1.5 flex-1 min-w-0 text-left"
          onClick={() => onSelectChannel(thread.id)}
        >
          {thread.is_private ? (
            <Lock className={cn("h-3.5 w-3.5 flex-shrink-0 opacity-70", (activeThread || unread > 0) && "opacity-100")} />
          ) : (
            <MessageSquare className={cn("h-3.5 w-3.5 flex-shrink-0 opacity-70", (activeThread || unread > 0) && "opacity-100")} />
          )}
          <span className={cn("truncate", unread > 0 && !activeThread && "font-semibold text-foreground")}>{thread.name}</span>
          {mentions > 0 ? (
            <span className="ml-auto h-4 min-w-4 px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold flex items-center justify-center flex-shrink-0">
              {mentions > 99 ? "99+" : mentions}
            </span>
          ) : unread > 0 ? (
            <span className="ml-auto h-4 min-w-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-bold flex items-center justify-center flex-shrink-0">
              {unread > 99 ? "99+" : unread}
            </span>
          ) : null}
        </button>
      </div>
    );
  };

  const channelRow = (channel: ServerChannel) => {
    const bits = permBits(channel.permissions);
    const canView = hasPerm(bits, PERMISSIONS.VIEW_CHANNEL);
    if (!canView) return null;
    const active = selectedChannelId === channel.id || searchParams.get("ch") === channel.id;
    const unread = channel.unread_count;
    const mentions = channel.mention_count || 0;
    const channelThreads = threadsByParent.get(channel.id) || [];
    return (
      <Fragment key={channel.id}>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              draggable={canManageChannels && channel.kind === "channel"}
              onDragStart={(e) => {
                setDraggedChannelId(channel.id);
                dragLayoutRef.current = buildGroups(displayChannels);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", channel.id);
              }}
              onDragOver={(e) => handleRowDragOver(e, channel)}
              onDrop={(e) => {
                e.preventDefault();
                void persistDragLayout(dragLayoutRef.current);
              }}
              onDragEnd={() => {
                if (dragLayoutRef.current) void persistDragLayout(dragLayoutRef.current);
                else setDraggedChannelId(null);
              }}
              className={cn(
                "group relative flex items-center gap-1 rounded-md mx-2 px-2 py-2.5 sm:py-1.5 text-sm cursor-pointer transition-colors",
                active ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium" : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-foreground",
                draggedChannelId === channel.id && "opacity-50",
              )}
            >
              {unread > 0 && !active && (
                <span className="absolute left-0 top-1/2 h-2 w-1 -translate-y-1/2 rounded-r-full bg-foreground" />
              )}
              <button
                type="button"
                className="flex items-center gap-1.5 flex-1 min-w-0 text-left"
                onClick={() => onSelectChannel(channel.id)}
                onMouseEnter={() => {
                  void import("@/components/chat/messages/messagePrefetch").then((m) =>
                    m.prefetchConversationMessages(channel.id, { showReceipts: false }),
                  );
                }}
              >
                {channel.kind === "voice" ? (
                  <Volume2 className={cn("h-4 w-4 flex-shrink-0 opacity-70", (active || unread > 0) && "opacity-100")} />
                ) : channel.is_announcement ? (
                  <Megaphone className={cn("h-4 w-4 flex-shrink-0 opacity-70", (active || unread > 0) && "opacity-100")} />
                ) : channel.is_private ? (
                  <Lock className={cn("h-4 w-4 flex-shrink-0 opacity-70", (active || unread > 0) && "opacity-100")} />
                ) : (
                  <Hash className={cn("h-4 w-4 flex-shrink-0 opacity-70", (active || unread > 0) && "opacity-100")} />
                )}
                <span className={cn("truncate", unread > 0 && !active && "font-semibold text-foreground")}>{channel.name}</span>
                {(channel.rate_limit_per_user || 0) > 0 && (
                  <Timer className="h-3.5 w-3.5 flex-shrink-0 opacity-60" aria-label={`Slowmode ${channel.rate_limit_per_user}s`} />
                )}
                {channel.kind === "voice" && (channel.user_limit || 0) > 0 && (channel.voice_occupants?.length || 0) >= (channel.user_limit || 0) && (
                  <span className="flex-shrink-0 rounded-full bg-destructive/15 px-1.5 py-0.5 text-[10px] font-bold text-destructive">Full</span>
                )}
                {mentions > 0 ? (
                  <span className="ml-auto h-4 min-w-4 px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold flex items-center justify-center flex-shrink-0">
                    {mentions > 99 ? "99+" : mentions}
                  </span>
                ) : unread > 0 ? (
                  <span className="ml-auto h-4 min-w-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-bold flex items-center justify-center flex-shrink-0">
                    {unread > 99 ? "99+" : unread}
                  </span>
                ) : null}
              </button>
              {canInvite && (
                <button
                  type="button"
                  className="opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-70 h-6 w-6 flex items-center justify-center rounded hover:bg-sidebar-accent flex-shrink-0"
                  aria-label={`Invite people to ${channel.name}`}
                  title="Invite people"
                  onClick={() => setInviteOpen(true)}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                </button>
              )}
              {canManageChannels && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-70 h-6 w-6 flex items-center justify-center rounded hover:bg-sidebar-accent flex-shrink-0"
                      aria-label={`Channel options for ${channel.name}`}
                    >
                      <Settings className="h-3.5 w-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-44">
                    <DropdownMenuItem onClick={() => void handleMarkChannelRead(channel.id)}>
                      <CheckCheck className="h-4 w-4 mr-2" /> Mark as Read
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => openEditChannel(channel)}>
                      <Pencil className="h-4 w-4 mr-2" /> Edit Channel
                    </DropdownMenuItem>
                    {canManageRoles && (
                      <DropdownMenuItem onClick={() => setPermsChannel(channel)}>
                        <ShieldCheck className="h-4 w-4 mr-2" /> Permissions
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem className="text-destructive" onClick={() => void handleDeleteChannel(channel)}>
                      <Trash2 className="h-4 w-4 mr-2" /> Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="w-52">
            <ContextMenuItem onClick={() => void handleMarkChannelRead(channel.id)}>
              <CheckCheck className="h-4 w-4 mr-2" /> Mark Channel as Read
            </ContextMenuItem>
            {canInvite && (
              <ContextMenuItem onClick={() => setInviteOpen(true)}>
                <UserPlus className="h-4 w-4 mr-2" /> Invite People
              </ContextMenuItem>
            )}
            {canManageChannels && (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem onClick={() => openEditChannel(channel)}>
                  <Pencil className="h-4 w-4 mr-2" /> Edit Channel
                </ContextMenuItem>
                {canManageRoles && (
                  <ContextMenuItem onClick={() => setPermsChannel(channel)}>
                    <ShieldCheck className="h-4 w-4 mr-2" /> Permissions
                  </ContextMenuItem>
                )}
                <ContextMenuItem className="text-destructive" onClick={() => void handleDeleteChannel(channel)}>
                  <Trash2 className="h-4 w-4 mr-2" /> Delete Channel
                </ContextMenuItem>
              </>
            )}
          </ContextMenuContent>
        </ContextMenu>
        {channel.kind === "voice" && (channel.voice_occupants?.length || 0) > 0 && (
          <div className="ml-9 mr-2 space-y-1 pb-1.5 pt-0.5">
            {channel.voice_occupants!.map((uid) => {
              const member = detail?.members.find((m) => m.user_id === uid);
              const label = member?.display_name || member?.username || "Someone";
              return (
                <div key={uid} className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full bg-primary/20 text-[9px] font-bold text-primary">
                    {label[0]?.toUpperCase() || "?"}
                  </span>
                  <span className="truncate">{label}</span>
                </div>
              );
            })}
          </div>
        )}
        {channelThreads.map(threadRow)}
      </Fragment>
    );
  };

  if (!detail) {
    return (
      <div className="w-60 flex-shrink-0 bg-sidebar/50 border-r border-sidebar-border flex items-center justify-center">
        <div className="h-5 w-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="w-60 flex-shrink-0 bg-sidebar/50 border-r border-sidebar-border flex flex-col h-full">
      {/* Server banner + name header (Discord-style): banner image or color
          gradient fills the top of the sidebar, name overlays its bottom. */}
      <div className="relative flex-shrink-0">
        {detail.server.banner_url ? (
          <ServerBannerImage src={detail.server.banner_url} />
        ) : detail.server.banner_gradient ? (
          <div
            className="h-28 w-full"
            style={{ background: bannerGradientCss(detail.server.banner_gradient) }}
          />
        ) : null}
        <div
          className={
            detail.server.banner_url || detail.server.banner_gradient
              ? "absolute inset-x-0 bottom-0 flex h-12 items-center gap-1 bg-gradient-to-t from-black/70 via-black/30 to-transparent px-3"
              : "flex h-12 items-center gap-1 border-b border-sidebar-border px-3"
          }
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 py-1 text-left transition-colors",
                  detail.server.banner_url || detail.server.banner_gradient
                    ? "text-white hover:bg-white/10"
                    : "hover:bg-sidebar-accent/50",
                )}
              >
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span className="truncate text-sm font-semibold">{detail.server.name}</span>
                  {detail.server.is_verified && <ServerVerifiedBadge />}
                </span>
                <ChevronDown className="h-4 w-4 flex-shrink-0 opacity-80" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              {canInvite && (
                <DropdownMenuItem onClick={() => setInviteOpen(true)}>
                  <UserPlus className="h-4 w-4 mr-2" /> Invite People
                </DropdownMenuItem>
              )}
              {canManageChannels && (
                <>
                  <DropdownMenuItem onClick={() => { setCreateChannelPreset(null); setCreateChannelOpen(true); }}>
                    <Hash className="h-4 w-4 mr-2" /> Create Channel
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setCreateCategoryOpen(true)}>
                    <Plus className="h-4 w-4 mr-2" /> Create Category
                  </DropdownMenuItem>
                </>
              )}
              {canManageServer && (
                <DropdownMenuItem onClick={() => navigate(`/s/${serverId}/settings`)}>
                  <Settings className="h-4 w-4 mr-2" /> Server Settings
                </DropdownMenuItem>
              )}
              {canManageRoles && (
                <DropdownMenuItem onClick={() => navigate(`/s/${serverId}/settings?section=roles`)}>
                  <ShieldCheck className="h-4 w-4 mr-2" /> Roles
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive" onClick={handleLeave}>
                <LogOut className="h-4 w-4 mr-2" /> Leave Server
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {canInvite && (
            <button
              type="button"
              onClick={() => setInviteOpen(true)}
              aria-label="Invite people"
              title="Invite people"
              className={cn(
                "flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md transition-colors",
                detail.server.banner_url || detail.server.banner_gradient
                  ? "text-white hover:bg-white/15"
                  : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground",
              )}
            >
              <UserPlus className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-shrink-0 items-center gap-2 px-4 py-2 text-sm text-muted-foreground">
        <Users className="h-4 w-4" />
        Members: {detail.members.length}
      </div>

      <ScrollArea className="flex-1">
        <div className="py-2">
          {uncategorized.length > 0 && (
            <div
              className="space-y-0.5"
              onDragOver={(e) => handleCategoryDragOver(e, null)}
              onDrop={(e) => { e.preventDefault(); void persistDragLayout(dragLayoutRef.current); }}
            >
              {canManageChannels && (
                <div className="group flex items-center px-2 py-1">
                  <span className="flex-1 truncate text-xs font-semibold uppercase tracking-wide text-muted-foreground">Text Channels</span>
                  <button
                    type="button"
                    className="opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-70 h-5 w-5 flex items-center justify-center rounded hover:bg-sidebar-accent flex-shrink-0"
                    onClick={() => { setCreateChannelPreset(null); setCreateChannelOpen(true); }}
                    aria-label="Add channel"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              {uncategorized.map(channelRow)}
            </div>
          )}

          {displayCategories.map((cat) => {
            const isCollapsed = !!collapsed[cat.id];
            const catChannels = byCategory.get(cat.id) || [];
            return (
              <div
                key={cat.id}
                className="mt-2"
                onDragOver={(e) => handleCategoryDragOver(e, cat.id)}
                onDrop={(e) => { e.preventDefault(); void persistDragLayout(dragLayoutRef.current); }}
              >
                <ContextMenu>
                  <ContextMenuTrigger asChild>
                <div
                  draggable={canManageChannels}
                  onDragStart={(e) => {
                    setDraggedCategoryId(cat.id);
                    dragLayoutRef.current = buildGroups(displayChannels);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", cat.id);
                  }}
                  onDragOver={(e) => handleCategoryHeaderDragOver(e, cat.id)}
                  onDrop={(e) => {
                    e.preventDefault();
                    void persistDragLayout(dragLayoutRef.current);
                  }}
                  onDragEnd={() => {
                    if (dragLayoutRef.current) void persistDragLayout(dragLayoutRef.current);
                    else {
                      setDraggedCategoryId(null);
                      setDraggedChannelId(null);
                    }
                  }}
                  className={cn(
                    "group flex items-center px-2 py-1",
                    canManageChannels && "cursor-grab active:cursor-grabbing",
                    draggedCategoryId === cat.id && "opacity-50",
                  )}
                >
                  {canManageChannels && (
                    <GripVertical className="mr-0.5 h-3.5 w-3.5 flex-shrink-0 text-muted-foreground opacity-0 group-hover:opacity-60 [@media(hover:none)]:opacity-40" />
                  )}
                  <button
                    type="button"
                    className="flex items-center gap-1 flex-1 min-w-0 text-left"
                    onClick={() => setCollapsed((prev) => {
                      const next = { ...prev, [cat.id]: !prev[cat.id] };
                      try { localStorage.setItem(`veyra:collapsed:${serverId}`, JSON.stringify(next)); } catch { void 0; }
                      return next;
                    })}
                  >
                    {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground truncate">{cat.name}</span>
                    {isCollapsed && catChannels.some((c) => c.unread_count > 0) && (
                      <span className="ml-1.5 h-2 w-2 flex-shrink-0 rounded-full bg-foreground" />
                    )}
                  </button>
                  {canManageChannels && (
                    <>
                      <button
                        type="button"
                        className="opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-70 h-5 w-5 flex items-center justify-center rounded hover:bg-sidebar-accent flex-shrink-0"
                        onClick={() => {
                          setCreateChannelPreset(cat.id);
                          setCreateChannelOpen(true);
                        }}
                        aria-label={`Add channel to ${cat.name}`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            className="opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-70 h-5 w-5 flex items-center justify-center rounded hover:bg-sidebar-accent flex-shrink-0"
                            aria-label={`Category options for ${cat.name}`}
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48">
                          <DropdownMenuItem onClick={() => void handleMarkCategoryRead(cat.id)}>
                            <CheckCheck className="h-4 w-4 mr-2" /> Mark Category as Read
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => { setRenamingCategory(cat); setRenameCategoryValue(cat.name); }}>
                            <Pencil className="h-4 w-4 mr-2" /> Edit Category
                          </DropdownMenuItem>
                          {canManageRoles && (
                            <DropdownMenuItem onClick={() => setPermsCategory(cat)}>
                              <ShieldCheck className="h-4 w-4 mr-2" /> Permissions
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="text-destructive" onClick={() => setDeletingCategory(cat)}>
                            <Trash2 className="h-4 w-4 mr-2" /> Delete Category
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </>
                  )}
                </div>
                  </ContextMenuTrigger>
                  <ContextMenuContent className="w-52">
                    <ContextMenuItem onClick={() => void handleMarkCategoryRead(cat.id)}>
                      <CheckCheck className="h-4 w-4 mr-2" /> Mark Category as Read
                    </ContextMenuItem>
                    {canManageChannels && (
                      <>
                        <ContextMenuItem onClick={() => { setCreateChannelPreset(cat.id); setCreateChannelOpen(true); }}>
                          <Plus className="h-4 w-4 mr-2" /> Create Channel
                        </ContextMenuItem>
                        <ContextMenuSeparator />
                        <ContextMenuItem onClick={() => { setRenamingCategory(cat); setRenameCategoryValue(cat.name); }}>
                          <Pencil className="h-4 w-4 mr-2" /> Edit Category
                        </ContextMenuItem>
                        {canManageRoles && (
                          <ContextMenuItem onClick={() => setPermsCategory(cat)}>
                            <ShieldCheck className="h-4 w-4 mr-2" /> Permissions
                          </ContextMenuItem>
                        )}
                        <ContextMenuItem className="text-destructive" onClick={() => setDeletingCategory(cat)}>
                          <Trash2 className="h-4 w-4 mr-2" /> Delete Category
                        </ContextMenuItem>
                      </>
                    )}
                  </ContextMenuContent>
                </ContextMenu>
                {!isCollapsed && <div className="space-y-0.5">{catChannels.map(channelRow)}</div>}
              </div>
            );
          })}

        </div>
      </ScrollArea>

      <div className="border-t border-sidebar-border px-3 py-2 flex items-center gap-2 flex-shrink-0">
        <div className="flex-1 min-w-0">
          <p className="text-xs font-medium truncate">{detail.server.name}</p>
          <p className="text-[10px] text-muted-foreground">{detail.members.length} members</p>
        </div>
        <button
          type="button"
          className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-sidebar-accent text-muted-foreground"
          onClick={() => navigate(`/s/${serverId}/settings`)}
          aria-label="Server settings"
        >
          <Settings className="h-4 w-4" />
        </button>
      </div>

      <InviteDialog
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        serverId={serverId}
        serverName={detail.server.name}
        channels={channels}
        landChannelId={selectedChannelId}
        landChannelName={channels.find((c) => c.id === selectedChannelId)?.name}
      />
      {permsChannel && (
        <ChannelPermissionsDialog
          open={!!permsChannel}
          onOpenChange={(open) => !open && setPermsChannel(null)}
          scope={{ kind: "channel", channel: permsChannel }}
          detail={detail}
          onChanged={refresh}
        />
      )}
      {permsCategory && detail && (
        <ChannelPermissionsDialog
          open={!!permsCategory}
          onOpenChange={(open) => !open && setPermsCategory(null)}
          scope={{ kind: "category", category: permsCategory }}
          detail={detail}
          onChanged={refresh}
        />
      )}

      <Dialog open={!!renamingCategory} onOpenChange={(open) => !open && setRenamingCategory(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Edit Category</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="category-name">Name</Label>
              <Input
                id="category-name"
                value={renameCategoryValue}
                maxLength={100}
                onChange={(e) => setRenameCategoryValue(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === "Enter" && renamingCategory) {
                    const name = renameCategoryValue.trim();
                    if (name && name !== renamingCategory.name) {
                      try {
                        await updateCategory(renamingCategory.id, { name });
                        setRenamingCategory(null);
                        await refresh();
                      } catch (err: any) {
                        toast({ title: "Couldn't rename category", description: err.message, variant: "destructive" });
                      }
                    } else {
                      setRenamingCategory(null);
                    }
                  }
                }}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenamingCategory(null)}>Cancel</Button>
            <Button
              onClick={async () => {
                if (!renamingCategory) return;
                const name = renameCategoryValue.trim();
                if (!name) return;
                try {
                  await updateCategory(renamingCategory.id, { name });
                  setRenamingCategory(null);
                  await refresh();
                } catch (err: any) {
                  toast({ title: "Couldn't rename category", description: err.message, variant: "destructive" });
                }
              }}
              disabled={!renameCategoryValue.trim()}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deletingCategory} onOpenChange={(open) => !open && setDeletingCategory(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{deletingCategory?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              Channels in this category become uncategorized. They are not deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deletingCategoryBusy}
              onClick={async () => {
                if (!deletingCategory) return;
                setDeletingCategoryBusy(true);
                try {
                  await deleteCategory(deletingCategory.id);
                  setDeletingCategory(null);
                  await refresh();
                } catch (err: any) {
                  toast({ title: "Couldn't delete category", description: err.message, variant: "destructive" });
                } finally {
                  setDeletingCategoryBusy(false);
                }
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deletingCategoryBusy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Delete Category
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={!!renamingChannel} onOpenChange={(open) => !open && setRenamingChannel(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Edit Channel</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="channel-name">Name</Label>
              <Input
                id="channel-name"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleSaveChannelEdit();
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="channel-type">Channel Type</Label>
              <Select value={renameKind} onValueChange={(v) => setRenameKind(v as "text" | "voice")}>
                <SelectTrigger id="channel-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="text">Text channel</SelectItem>
                  <SelectItem value="voice">Voice channel</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Switching to voice removes the topic, slowmode, and announcement posting.</p>
            </div>
            {renameKind === "voice" && (
              <div className="space-y-1.5">
                <Label htmlFor="channel-user-limit">User Limit</Label>
                <Select value={renameUserLimit} onValueChange={setRenameUserLimit}>
                  <SelectTrigger id="channel-user-limit"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {VOICE_USER_LIMIT_OPTIONS.map(([value, label]) => (
                      <SelectItem key={value} value={String(value)}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className={cn("space-y-1.5", renameKind === "voice" && "pointer-events-none opacity-50")}>
              <Label htmlFor="channel-topic">Topic</Label>
              <Input
                id="channel-topic"
                value={renameTopic}
                onChange={(e) => setRenameTopic(e.target.value)}
                placeholder="What's this channel about?"
                maxLength={1024}
              />
            </div>
            <div className={cn("space-y-1.5", renameKind === "voice" && "pointer-events-none opacity-50")}>
              <Label htmlFor="channel-slowmode">Slowmode</Label>
              <Select value={renameSlowmode} onValueChange={setRenameSlowmode}>
                <SelectTrigger id="channel-slowmode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SLOWMODE_OPTIONS.map(([seconds, label]) => (
                    <SelectItem key={seconds} value={String(seconds)}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Members without Manage Messages can only send once per interval.</p>
            </div>
            <div className={cn("flex items-center justify-between gap-4 rounded-lg border border-border p-3", renameKind === "voice" && "pointer-events-none opacity-50")}>
              <div className="flex items-start gap-2.5">
                <Megaphone className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />
                <div className="space-y-0.5">
                  <Label htmlFor="channel-announcement" className="text-sm font-medium">Announcement channel</Label>
                  <p className="text-xs text-muted-foreground">
                    Only members with the Send Messages permission can post here.
                  </p>
                </div>
              </div>
              <Switch id="channel-announcement" checked={renameAnnouncement} onCheckedChange={setRenameAnnouncement} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenamingChannel(null)}>Cancel</Button>
            <Button onClick={() => void handleSaveChannelEdit()} disabled={renameSaving || !renameValue.trim()}>
              {renameSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save Channel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CreateChannelDialog
        open={createChannelOpen}
        onOpenChange={setCreateChannelOpen}
        serverId={serverId}
        categories={categories}
        roles={detail.roles}
        presetCategoryId={createChannelPreset}
        onCreated={async (channelId) => {
          await refresh();
          onSelectChannel(channelId);
        }}
      />
      <CreateCategoryDialog
        open={createCategoryOpen}
        onOpenChange={setCreateCategoryOpen}
        serverId={serverId}
        onCreated={async () => {
          await refresh();
        }}
      />
    </div>
  );
}
