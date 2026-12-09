import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useGlobalPresence } from "@/hooks/usePresence";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover, PopoverContent, PopoverTrigger,
} from "@/components/ui/popover";
import {
  Hand, Search, MessageCircle, MoreVertical, X, Info, ArrowLeft, Loader2, Ban, ShieldOff,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { UserProfileDialog } from "@/components/profile/UserProfileDialog";
import { cn } from "@/lib/utils";

interface FriendProfile {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  custom_status_text?: string | null;
  custom_status_emoji?: string | null;
  custom_status_expires_at?: string | null;
}

interface FriendRequestRow {
  id: string;
  sender_id: string;
  receiver_id: string;
  status: string;
}

type Tab = "online" | "all" | "pending" | "add";

export default function FriendsPage({ onBack }: { onBack?: () => void }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { onlineUsers } = useGlobalPresence();
  const [tab, setTab] = useState<Tab>("online");
  const [friends, setFriends] = useState<FriendProfile[]>([]);
  const [incoming, setIncoming] = useState<FriendRequestRow[]>([]);
  const [outgoing, setOutgoing] = useState<FriendRequestRow[]>([]);
  const [profilesById, setProfilesById] = useState<Map<string, FriendProfile>>(new Map());
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  const [addUsername, setAddUsername] = useState("");
  const [sending, setSending] = useState(false);
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());

  const load = async () => {
    if (!user) return;
    const { data: blockedRows } = await supabase
      .from("blocked_users")
      .select("blocked_id")
      .eq("blocker_id", user.id);
    setBlockedIds(new Set((blockedRows ?? []).map((r: any) => r.blocked_id as string)));
    const { data, error } = await supabase
      .from("friend_requests")
      .select("id, sender_id, receiver_id, status");
    if (error || !data) {
      setLoading(false);
      return;
    }
    const rows = data as FriendRequestRow[];
    const accepted = rows.filter((r) => r.status === "accepted");
    const inc = rows.filter((r) => r.status === "pending" && r.receiver_id === user.id);
    const out = rows.filter((r) => r.status === "pending" && r.sender_id === user.id);
    setIncoming(inc);
    setOutgoing(out);

    const ids = new Set<string>();
    for (const r of accepted) ids.add(r.sender_id === user.id ? r.receiver_id : r.sender_id);
    for (const r of inc) ids.add(r.sender_id);
    for (const r of out) ids.add(r.receiver_id);

    if (ids.size === 0) {
      setFriends([]);
      setProfilesById(new Map());
      setLoading(false);
      return;
    }
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, username, display_name, avatar_url, custom_status_text, custom_status_emoji, custom_status_expires_at")
      .in("id", [...ids]);
    const map = new Map<string, FriendProfile>();
    for (const p of (profiles ?? []) as FriendProfile[]) map.set(p.id, p);
    setProfilesById(map);
    // Dedupe by friend id: reciprocal accepted rows (both directions stored
    // as separate accepted requests) would otherwise render the same person
    // twice in the Online list and Active Now.
    const friendIds = new Set<string>();
    for (const r of accepted) friendIds.add(r.sender_id === user.id ? r.receiver_id : r.sender_id);
    setFriends(
      [...friendIds]
        .map((id) => map.get(id))
        .filter((p): p is FriendProfile => Boolean(p)),
    );
    setLoading(false);
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const matchesSearch = (p: FriendProfile) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      (p.display_name || "").toLowerCase().includes(q) ||
      p.username.toLowerCase().includes(q)
    );
  };

  const onlineFriends = useMemo(
    () => friends.filter((f) => onlineUsers.has(f.id) && matchesSearch(f)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [friends, onlineUsers, search],
  );
  const allFriends = useMemo(
    () =>
      friends
        .filter(matchesSearch)
        .sort((a, b) => {
          const aOnline = onlineUsers.has(a.id) ? 0 : 1;
          const bOnline = onlineUsers.has(b.id) ? 0 : 1;
          if (aOnline !== bOnline) return aOnline - bOnline;
          return (a.display_name || a.username).localeCompare(b.display_name || b.username);
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [friends, search, onlineUsers],
  );

  const blockFriend = async (profile: FriendProfile) => {
    if (!user) return;
    const { error } = await supabase
      .from("blocked_users")
      .insert({ blocker_id: user.id, blocked_id: profile.id });
    if (error && !error.message.toLowerCase().includes("duplicate")) {
      toast({ title: "Couldn't block user", description: error.message, variant: "destructive" });
      return;
    }
    await supabase
      .from("friend_requests")
      .delete()
      .or(
        `and(sender_id.eq.${user.id},receiver_id.eq.${profile.id}),and(sender_id.eq.${profile.id},receiver_id.eq.${user.id})`,
      );
    setBlockedIds((prev) => new Set(prev).add(profile.id));
    setFriends((prev) => prev.filter((f) => f.id !== profile.id));
    setIncoming((prev) => prev.filter((r) => r.sender_id !== profile.id));
    setOutgoing((prev) => prev.filter((r) => r.receiver_id !== profile.id));
    toast({ title: "User blocked" });
  };

  const unblockFriend = async (profile: FriendProfile) => {
    if (!user) return;
    const { error } = await supabase
      .from("blocked_users")
      .delete()
      .eq("blocker_id", user.id)
      .eq("blocked_id", profile.id);
    if (error) {
      toast({ title: "Couldn't unblock user", description: error.message, variant: "destructive" });
      return;
    }
    setBlockedIds((prev) => {
      const next = new Set(prev);
      next.delete(profile.id);
      return next;
    });
    toast({ title: "User unblocked" });
  };

  const statusText = (p: FriendProfile) => {
    const customActive =
      p.custom_status_text &&
      (!p.custom_status_expires_at || new Date(p.custom_status_expires_at) > new Date());
    if (customActive) {
      return `${p.custom_status_emoji ? `${p.custom_status_emoji} ` : ""}${p.custom_status_text}`;
    }
    return onlineUsers.has(p.id) ? "Online" : "Offline";
  };

  const openDm = async (otherId: string) => {
    const { data, error } = await supabase.rpc("get_or_create_dm", {
      _other_user_id: otherId,
    });
    if (error) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
      return;
    }
    navigate(`/chat?c=${data as unknown as string}`);
  };

  const respondRequest = async (requestId: string, accept: boolean) => {
    const previousIncoming = incoming;
    setIncoming((prev) => prev.filter((r) => r.id !== requestId));
    const { error } = await supabase
      .from("friend_requests")
      .update({ status: accept ? "accepted" : "rejected" })
      .eq("id", requestId);
    if (error) {
      setIncoming(previousIncoming);
      toast({ title: "Error", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: accept ? "Friend added!" : "Request declined" });
    void load();
  };

  const cancelRequest = async (requestId: string) => {
    setOutgoing((prev) => prev.filter((r) => r.id !== requestId));
    const { error } = await supabase.from("friend_requests").delete().eq("id", requestId);
    if (error) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
      void load();
    }
  };

  const removeFriend = async (profile: FriendProfile) => {
    if (!user) return;
    const { error } = await supabase
      .from("friend_requests")
      .delete()
      .or(
        `and(sender_id.eq.${user.id},receiver_id.eq.${profile.id}),and(sender_id.eq.${profile.id},receiver_id.eq.${user.id})`,
      );
    if (error) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: "Friend removed" });
    setFriends((prev) => prev.filter((f) => f.id !== profile.id));
  };

  const sendByUsername = async () => {
    const name = addUsername.trim();
    if (!user || !name || sending) return;
    setSending(true);
    try {
      const { data: targetUser } = await supabase
        .from("profiles")
        .select("*")
        .eq("username", name)
        .maybeSingle();
      if (!targetUser) {
        toast({ title: "User not found", variant: "destructive" });
        return;
      }
      if (targetUser.id === user.id) {
        toast({ title: "You can't add yourself", variant: "destructive" });
        return;
      }
      const { data: existing } = await supabase
        .from("friend_requests")
        .select("*")
        .or(
          `and(sender_id.eq.${user.id},receiver_id.eq.${targetUser.id}),and(sender_id.eq.${targetUser.id},receiver_id.eq.${user.id})`,
        );
      const blocking = (existing ?? []).find(
        (r: any) => r.status === "pending" || r.status === "accepted",
      );
      if (blocking) {
        toast({
          title:
            blocking.status === "accepted"
              ? "You're already friends"
              : "Friend request already pending",
          variant: "destructive",
        });
        return;
      }
      await supabase
        .from("friend_requests")
        .delete()
        .eq("sender_id", targetUser.id)
        .eq("receiver_id", user.id);
      const { error } = await supabase
        .from("friend_requests")
        .upsert(
          { sender_id: user.id, receiver_id: targetUser.id, status: "pending" },
          { onConflict: "sender_id,receiver_id" },
        );
      if (error) throw error;
      toast({ title: "Friend request sent!" });
      setAddUsername("");
      void load();
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } finally {
      setSending(false);
    }
  };

  const renderProfile = (p: FriendProfile) => {
    const online = onlineUsers.has(p.id);
    return (
      <div
        key={p.id}
        className="flex items-center gap-3 border-b border-border/50 px-3 py-2.5 transition-colors hover:bg-accent/40 sm:px-4"
      >
        <button
          type="button"
          onClick={() => setProfileUserId(p.id)}
          className="relative flex-shrink-0"
          aria-label={`View ${p.display_name || p.username}'s profile`}
        >
          <Avatar className="h-10 w-10">
            <AvatarImage src={p.avatar_url || undefined} />
            <AvatarFallback>{p.username?.[0]?.toUpperCase() || "?"}</AvatarFallback>
          </Avatar>
          <span
            className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-background ${
              online ? "bg-green-500" : "bg-muted-foreground"
            }`}
          />
        </button>
        <button
          type="button"
          onClick={() => setProfileUserId(p.id)}
          className="min-w-0 flex-1 text-left"
        >
          <p className="truncate text-[15px] font-medium leading-tight">
            {p.display_name || p.username}
          </p>
          <p className="truncate text-xs leading-tight text-muted-foreground">{statusText(p)}</p>
        </button>
        {tab !== "pending" && (
          <>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              className="h-9 w-9 flex-shrink-0 rounded-full"
              onClick={() => void openDm(p.id)}
              aria-label={`Message ${p.display_name || p.username}`}
              title="Message"
            >
              <MessageCircle className="h-5 w-5" />
            </Button>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="h-9 w-9 flex-shrink-0 rounded-full"
                  aria-label="More actions"
                >
                  <MoreVertical className="h-5 w-5" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-52 p-1.5" align="end">
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                  onClick={() => setProfileUserId(p.id)}
                >
                  View Profile
                </button>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-destructive transition-colors hover:bg-destructive/10"
                  onClick={() => void removeFriend(p)}
                >
                  Remove Friend
                </button>
                {blockedIds.has(p.id) ? (
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                    onClick={() => void unblockFriend(p)}
                  >
                    <ShieldOff className="h-4 w-4" /> Unblock User
                  </button>
                ) : (
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-destructive transition-colors hover:bg-destructive/10"
                    onClick={() => void blockFriend(p)}
                  >
                    <Ban className="h-4 w-4" /> Block User
                  </button>
                )}
              </PopoverContent>
            </Popover>
          </>
        )}
      </div>
    );
  };

  const renderPendingFromProfile = (profileId: string, request: FriendRequestRow, direction: "in" | "out") => {
    const p = profilesById.get(profileId);
    if (!p) return null;
    return (
      <div
        key={request.id}
        className="flex items-center gap-3 border-b border-border/50 px-3 py-2.5 transition-colors hover:bg-accent/40 sm:px-4"
      >
        <button
          type="button"
          onClick={() => setProfileUserId(p.id)}
          className="relative flex-shrink-0"
          aria-label={`View ${p.display_name || p.username}'s profile`}
        >
          <Avatar className="h-10 w-10">
            <AvatarImage src={p.avatar_url || undefined} />
            <AvatarFallback>{p.username?.[0]?.toUpperCase() || "?"}</AvatarFallback>
          </Avatar>
          {onlineUsers.has(p.id) && (
            <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-background bg-green-500" />
          )}
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-medium leading-tight">{p.display_name || p.username}</p>
          <p className="truncate text-xs leading-tight text-muted-foreground">
            {statusText(p)}
          </p>
        </div>
        {direction === "in" ? (
          <div className="flex flex-shrink-0 items-center gap-2">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              title="Block user"
              aria-label={`Block ${p.display_name || p.username}`}
              onClick={() => void blockFriend(p)}
            >
              <Ban className="h-4 w-4 text-destructive" />
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void respondRequest(request.id, true)}
            >
              Accept
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void respondRequest(request.id, false)}
            >
              Ignore
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="flex-shrink-0"
            onClick={() => void cancelRequest(request.id)}
          >
            Cancel
          </Button>
        )}
      </div>
    );
  };

  const tabButton = (value: Tab, label: string) => (
    <button
      key={value}
      type="button"
      onClick={() => setTab(value)}
      className={cn(
        "rounded-md px-2.5 py-1 text-sm transition-colors",
        tab === value
          ? "bg-accent font-medium text-accent-foreground"
          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
      )}
    >
      {label}
    </button>
  );

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-h-12 flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-border px-3 py-1.5 sm:gap-2 sm:px-4">
          {onBack && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="-ml-1 h-8 w-8 sm:hidden"
              onClick={onBack}
              aria-label="Back"
            >
              <ArrowLeft className="h-5 w-5" />
            </Button>
          )}
          <span className="flex items-center gap-1.5 font-semibold">
            <Hand className="h-5 w-5 text-muted-foreground" />
            Friends
          </span>
          <span className="mx-1 hidden h-6 w-px bg-border sm:block" />
          {tabButton("online", "Online")}
          {tabButton("all", "All")}
          {tabButton("pending", "Pending")}
          <Button
            type="button"
            size="sm"
            className="ml-auto"
            onClick={() => setTab("add")}
          >
            Add Friend
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {tab === "add" ? (
            <div className="max-w-2xl p-4 sm:p-6">
              <h3 className="text-base font-semibold">ADD FRIEND</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                You can add friends with their Veyra username.
              </p>
              <div className="mt-4 flex gap-2">
                <Input
                  value={addUsername}
                  onChange={(e) => setAddUsername(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void sendByUsername()}
                  placeholder="Enter a username"
                  className="h-11 bg-muted/70"
                  autoComplete="off"
                  spellCheck={false}
                />
                <Button
                  type="button"
                  className="h-11 flex-shrink-0"
                  disabled={sending || !addUsername.trim()}
                  onClick={() => void sendByUsername()}
                >
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send Friend Request"}
                </Button>
              </div>
            </div>
          ) : (
            <>
              {!bannerDismissed && (
                <div className="mx-3 mt-3 flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2.5 text-sm text-muted-foreground sm:mx-4">
                  <Info className="h-4 w-4 flex-shrink-0" />
                  <span className="flex-1">
                    Looking for accounts you've blocked or ignored?{" "}
                    <button
                      type="button"
                      className="text-primary hover:underline"
                      onClick={() => navigate("/settings")}
                    >
                      Go to settings
                    </button>
                  </span>
                  <button
                    type="button"
                    onClick={() => setBannerDismissed(true)}
                    aria-label="Dismiss"
                    className="flex-shrink-0 rounded p-0.5 transition-colors hover:bg-background/60"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}

              <div className="relative mx-3 mt-3 sm:mx-4">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search"
                  className="h-9 border-transparent bg-muted/70 pl-9"
                />
              </div>

              {loading ? (
                <div className="flex items-center justify-center py-16 text-muted-foreground">
                  <Loader2 className="h-6 w-6 animate-spin" />
                </div>
              ) : tab === "online" ? (
                <>
                  <p className="px-4 pb-1 pt-4 text-xs font-semibold text-muted-foreground">
                    Online — {onlineFriends.length}
                  </p>
                  {onlineFriends.length === 0 ? (
                    <p className="px-4 py-6 text-sm text-muted-foreground">
                      No friends are online right now.
                    </p>
                  ) : (
                    onlineFriends.map(renderProfile)
                  )}
                </>
              ) : tab === "all" ? (
                <>
                  <p className="px-4 pb-1 pt-4 text-xs font-semibold text-muted-foreground">
                    All Friends — {allFriends.length}
                  </p>
                  {allFriends.length === 0 ? (
                    <p className="px-4 py-6 text-sm text-muted-foreground">
                      {search ? "No friends match your search." : "You don't have any friends yet."}
                    </p>
                  ) : (
                    allFriends.map(renderProfile)
                  )}
                </>
              ) : (
                <>
                  <p className="px-4 pb-1 pt-4 text-xs font-semibold text-muted-foreground">
                    Pending Requests — {incoming.length}
                  </p>
                  {incoming.length === 0 && outgoing.length === 0 ? (
                    <p className="px-4 py-6 text-sm text-muted-foreground">
                      There are no pending friend requests.
                    </p>
                  ) : (
                    incoming.map((r) => renderPendingFromProfile(r.sender_id, r, "in"))
                  )}
                  {outgoing.length > 0 && (
                    <>
                      <p className="px-4 pb-1 pt-4 text-xs font-semibold text-muted-foreground">
                        Outgoing Requests — {outgoing.length}
                      </p>
                      {outgoing.map((r) => renderPendingFromProfile(r.receiver_id, r, "out"))}
                    </>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>

      <aside className="hidden w-80 flex-shrink-0 flex-col overflow-y-auto border-l border-border p-4 lg:flex">
        <h3 className="text-base font-semibold">Active Now</h3>
        <div className="mt-3 space-y-2">
          {friends.filter((f) => onlineUsers.has(f.id)).length === 0 ? (
            <p className="text-sm text-muted-foreground">No friends are online right now.</p>
          ) : (
            friends
              .filter((f) => onlineUsers.has(f.id))
              .slice(0, 10)
              .map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setProfileUserId(f.id)}
                  className="flex w-full items-center gap-3 rounded-xl bg-accent/40 p-3 text-left transition-colors hover:bg-accent/60"
                >
                  <div className="relative flex-shrink-0">
                    <Avatar className="h-10 w-10">
                      <AvatarImage src={f.avatar_url || undefined} />
                      <AvatarFallback>{f.username?.[0]?.toUpperCase() || "?"}</AvatarFallback>
                    </Avatar>
                    <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-background bg-green-500" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{f.display_name || f.username}</p>
                    <p className="truncate text-xs text-muted-foreground">{statusText(f)}</p>
                  </div>
                </button>
              ))
          )}
        </div>
      </aside>

      <UserProfileDialog
        userId={profileUserId}
        onOpenChange={(open) => !open && setProfileUserId(null)}
      />
    </div>
  );
}
