import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Hash, Plus, ChevronDown, ChevronRight, Settings, LogOut, UserPlus,
  Pencil, Trash2, ShieldCheck, Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Loader2, MoreHorizontal } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import {
  createChannel, deleteChannel,
  deleteCategory, updateChannel, updateCategory,
  createServerInvite, leaveServer, bannerGradientCss, type ServerChannel, type ServerCategory, type ServerDetail,
} from "@/lib/chat/servers";
import { useSignedChatUrl } from "@/hooks/useSignedChatUrl";
import { useServerBundle } from "@/hooks/useServerBundle";
import { loadServerBundle } from "@/lib/chat/serverCache";
import { hasPerm, PERMISSIONS, permBits } from "@/lib/chat/permissions";
import { InviteDialog } from "./dialogs/InviteDialog";
import { ChannelPermissionsDialog } from "./dialogs/ChannelPermissionsDialog";

interface ServerSidebarProps {
  serverId: string;
  selectedChannelId: string | null;
  onSelectChannel: (channelId: string) => void;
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
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [inviteOpen, setInviteOpen] = useState(false);
  const [renamingChannel, setRenamingChannel] = useState<ServerChannel | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [permsChannel, setPermsChannel] = useState<ServerChannel | null>(null);
  const [permsCategory, setPermsCategory] = useState<ServerCategory | null>(null);
  const [renamingCategory, setRenamingCategory] = useState<ServerCategory | null>(null);
  const [renameCategoryValue, setRenameCategoryValue] = useState("");
  const [deletingCategory, setDeletingCategory] = useState<ServerCategory | null>(null);
  const [deletingCategoryBusy, setDeletingCategoryBusy] = useState(false);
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

  const uncategorized = useMemo(
    () => channels.filter((c) => !c.category_id).sort((a, b) => a.position - b.position),
    [channels],
  );
  const byCategory = useMemo(() => {
    const map = new Map<string, ServerChannel[]>();
    for (const c of channels) {
      if (!c.category_id) continue;
      const list = map.get(c.category_id) || [];
      list.push(c);
      map.set(c.category_id, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.position - b.position);
    return map;
  }, [channels]);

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

  const channelRow = (channel: ServerChannel) => {
    const bits = permBits(channel.permissions);
    const canView = hasPerm(bits, PERMISSIONS.VIEW_CHANNEL);
    if (!canView) return null;
    const active = selectedChannelId === channel.id || searchParams.get("ch") === channel.id;
    const totalUnread = channel.unread_count;
    return (
      <div
        key={channel.id}
        className={cn(
          "group relative flex items-center gap-1 rounded-md mx-2 px-2 py-2.5 sm:py-1.5 text-sm cursor-pointer transition-colors",
          active ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium" : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-foreground",
        )}
      >
        {totalUnread > 0 && !active && (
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
          <Hash className={cn("h-4 w-4 flex-shrink-0 opacity-70", (active || totalUnread > 0) && "opacity-100")} />
          <span className={cn("truncate", totalUnread > 0 && !active && "font-semibold text-foreground")}>{channel.name}</span>
          {totalUnread > 0 && (
            <span className="ml-auto h-4 min-w-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-bold flex items-center justify-center flex-shrink-0">
              {totalUnread > 99 ? "99+" : totalUnread}
            </span>
          )}
        </button>
        {canManageChannels && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="opacity-0 group-hover:opacity-100 h-6 w-6 flex items-center justify-center rounded hover:bg-sidebar-accent flex-shrink-0"
                aria-label={`Channel options for ${channel.name}`}
              >
                <Settings className="h-3.5 w-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onClick={() => { setRenamingChannel(channel); setRenameValue(channel.name); }}>
                <Pencil className="h-4 w-4 mr-2" /> Rename
              </DropdownMenuItem>
              {canManageRoles && (
                <DropdownMenuItem onClick={() => setPermsChannel(channel)}>
                  <ShieldCheck className="h-4 w-4 mr-2" /> Permissions
                </DropdownMenuItem>
              )}
              <DropdownMenuItem className="text-destructive" onClick={() => handleDeleteChannel(channel)}>
                <Trash2 className="h-4 w-4 mr-2" /> Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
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
                <span className="flex-1 truncate text-sm font-semibold">{detail.server.name}</span>
                <ChevronDown className="h-4 w-4 flex-shrink-0 opacity-80" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              {canInvite && (
                <DropdownMenuItem onClick={() => setInviteOpen(true)}>
                  <UserPlus className="h-4 w-4 mr-2" /> Invite People
                </DropdownMenuItem>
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
            <div className="space-y-0.5">{uncategorized.map(channelRow)}</div>
          )}

          {categories.map((cat) => {
            const isCollapsed = !!collapsed[cat.id];
            const catChannels = byCategory.get(cat.id) || [];
            return (
              <div key={cat.id} className="mt-2">
                <div className="group flex items-center px-2 py-1">
                  <button
                    type="button"
                    className="flex items-center gap-1 flex-1 min-w-0 text-left"
                    onClick={() => setCollapsed((prev) => ({ ...prev, [cat.id]: !prev[cat.id] }))}
                  >
                    {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground truncate">{cat.name}</span>
                  </button>
                  {canManageChannels && (
                    <>
                      <button
                        type="button"
                        className="opacity-0 group-hover:opacity-100 h-5 w-5 flex items-center justify-center rounded hover:bg-sidebar-accent flex-shrink-0"
                        onClick={async () => {
                          try {
                            await createChannel(serverId, `new-channel`, { category_id: cat.id });
                            await refresh();
                          } catch (e: any) {
                            toast({ title: "Couldn't create channel", description: e.message, variant: "destructive" });
                          }
                        }}
                        aria-label={`Add channel to ${cat.name}`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            className="opacity-0 group-hover:opacity-100 h-5 w-5 flex items-center justify-center rounded hover:bg-sidebar-accent flex-shrink-0"
                            aria-label={`Category options for ${cat.name}`}
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48">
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
                onKeyDown={async (e) => {
                  if (e.key === "Enter" && renamingChannel) {
                    const name = renameValue.trim().toLowerCase().replace(/\s+/g, "-");
                    if (name) {
                      try {
                        await updateChannel(renamingChannel.id, { name });
                        setRenamingChannel(null);
                        await refresh();
                      } catch (err: any) {
                        toast({ title: "Couldn't rename", description: err.message, variant: "destructive" });
                      }
                    }
                  }
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="channel-topic">Topic</Label>
              <Input
                id="channel-topic"
                defaultValue={renamingChannel?.topic || ""}
                onBlur={async (e) => {
                  if (!renamingChannel) return;
                  const topic = e.target.value.trim();
                  if (topic !== (renamingChannel.topic || "")) {
                    try {
                      await updateChannel(renamingChannel.id, { topic: topic || null });
                      await refresh();
                    } catch (err: any) {
                      toast({ title: "Couldn't update topic", description: err.message, variant: "destructive" });
                    }
                  }
                }}
                placeholder="What's this channel about?"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenamingChannel(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
