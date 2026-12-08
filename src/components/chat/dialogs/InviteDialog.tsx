import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Dialog, DialogContent, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { toast } from "@/hooks/use-toast";
import { Loader2, Search, Check } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import {
  createServerInvite, listServerInvites,
  type ServerChannel, type ServerInvite,
} from "@/lib/chat/servers";

interface FriendEntry {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
}

interface InviteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  serverId: string;
  serverName?: string;
  channels: ServerChannel[];
  landChannelId?: string | null;
  landChannelName?: string;
}

export function InviteDialog({
  open, onOpenChange, serverId, serverName, channels, landChannelId, landChannelName,
}: InviteDialogProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [code, setCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [friends, setFriends] = useState<FriendEntry[]>([]);
  const [search, setSearch] = useState("");
  const [sentTo, setSentTo] = useState<Set<string>>(new Set());
  const [sendingTo, setSendingTo] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const inviteUrl = code ? `${window.location.origin}/invite/${code}` : "";
  const landingName =
    landChannelName ||
    channels.find((c) => c.id === landChannelId)?.name ||
    channels[0]?.name ||
    "general";

  const ensureCode = async (): Promise<string | null> => {
    if (code) return code;
    const targetChannelId = landChannelId || channels[0]?.id || null;
    const result = await createServerInvite(serverId, targetChannelId, {
      expires_in_hours: 720,
    });
    setCode(result.code);
    return result.code;
  };

  const load = async () => {
    setLoading(true);
    try {
      const invites = await listServerInvites(serverId).catch(() => [] as ServerInvite[]);
      const active = invites.find((inv) => {
        const expired = inv.expires_at && new Date(inv.expires_at) < new Date();
        const maxed = inv.max_uses != null && inv.uses >= inv.max_uses;
        return !expired && !maxed;
      });
      if (active) {
        setCode(active.code);
      } else {
        await ensureCode();
      }
    } catch { void 0; }

    if (user) {
      const { data: rows } = await supabase
        .from("friend_requests")
        .select("sender_id, receiver_id, status")
        .eq("status", "accepted");
      const ids = new Set<string>();
      for (const r of rows ?? []) {
        const other = (r as any).sender_id === user.id ? (r as any).receiver_id : (r as any).sender_id;
        if (other && other !== user.id) ids.add(other);
      }
      if (ids.size > 0) {
        const { data: profiles } = await supabase
          .from("profiles")
          .select("id, username, display_name, avatar_url")
          .in("id", [...ids]);
        setFriends((profiles ?? []) as FriendEntry[]);
      } else {
        setFriends([]);
      }
    }
    setLoading(false);
  };

  useEffect(() => {
    if (open) {
      setSentTo(new Set());
      setSearch("");
      setCopied(false);
      void load();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, serverId]);

  const visibleFriends = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return friends;
    return friends.filter(
      (f) =>
        (f.display_name || "").toLowerCase().includes(q) ||
        f.username.toLowerCase().includes(q),
    );
  }, [friends, search]);

  const handleCopy = async () => {
    const url = inviteUrl || (await ensureCode().then((c) => (c ? `${window.location.origin}/invite/${c}` : "")));
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: "Couldn't copy link", variant: "destructive" });
    }
  };

  const inviteFriend = async (friend: FriendEntry) => {
    if (!user || sendingTo || sentTo.has(friend.id)) return;
    setSendingTo(friend.id);
    try {
      const codeValue = await ensureCode();
      if (!codeValue) throw new Error("Couldn't create an invite link.");
      const url = `${window.location.origin}/invite/${codeValue}`;
      const { data: convId, error: dmError } = await supabase.rpc("get_or_create_dm", {
        _other_user_id: friend.id,
      });
      if (dmError) throw dmError;
      const { error } = await supabase.from("messages").insert({
        sender_id: user.id,
        conversation_id: convId as unknown as string,
        content: url,
      });
      if (error) throw error;
      setSentTo((prev) => new Set(prev).add(friend.id));
      toast({ title: `Invite sent to ${friend.display_name || friend.username}` });
    } catch (error: any) {
      toast({ title: "Couldn't send invite", description: error.message, variant: "destructive" });
    } finally {
      setSendingTo(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-0 sm:max-w-md overflow-hidden">
        <div className="px-5 pt-5">
          <DialogTitle className="text-lg font-semibold">
            Invite friends to {serverName || "your server"}
          </DialogTitle>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Recipients will land in <span className="font-medium text-foreground">#{landingName}</span>
          </p>
          <div className="relative mt-4">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search for friends"
              className="border-transparent bg-muted/70 pl-9"
            />
          </div>
        </div>

        <div className="max-h-72 min-h-[120px] overflow-y-auto px-2 py-2">
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : visibleFriends.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              {search ? "No friends match your search." : "No friends to invite yet."}
            </p>
          ) : (
            visibleFriends.map((friend) => {
              const sent = sentTo.has(friend.id);
              return (
                <div
                  key={friend.id}
                  className="flex items-center gap-3 rounded-lg px-3 py-2 transition-colors hover:bg-accent/50"
                >
                  <Avatar className="h-9 w-9 flex-shrink-0">
                    <AvatarImage src={friend.avatar_url || undefined} />
                    <AvatarFallback>{friend.username?.[0]?.toUpperCase() || "?"}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium leading-tight">
                      {friend.display_name || friend.username}
                    </p>
                    <p className="truncate text-xs leading-tight text-muted-foreground">
                      {friend.username}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={sent || sendingTo === friend.id}
                    onClick={() => void inviteFriend(friend)}
                    className="flex-shrink-0"
                  >
                    {sendingTo === friend.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : sent ? (
                      <>
                        <Check className="mr-1 h-4 w-4" /> Sent
                      </>
                    ) : (
                      "Invite"
                    )}
                  </Button>
                </div>
              );
            })
          )}
        </div>

        <div className="border-t border-border bg-muted/30 px-5 py-4">
          <p className="text-sm text-muted-foreground">
            Or, send a server invite <span className="font-medium text-foreground">link</span> to a friend
          </p>
          <div className="mt-2 flex gap-2">
            <Input
              readOnly
              value={inviteUrl || "Generating link…"}
              className="flex-1 bg-background font-mono text-sm"
              onFocus={(e) => e.target.select()}
            />
            <Button type="button" onClick={() => void handleCopy()} disabled={!inviteUrl}>
              {copied ? <Check className="h-4 w-4" /> : "Copy"}
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Your invite link expires in 30 days.{" "}
            <button
              type="button"
              className="text-primary hover:underline"
              onClick={() => {
                onOpenChange(false);
                navigate(`/s/${serverId}/settings?section=invites`);
              }}
            >
              Edit invite link
            </button>
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
