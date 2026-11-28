import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useGlobalPresence } from "@/hooks/usePresence";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { toast } from "@/hooks/use-toast";
import { UserPlus, Check, X, MoreVertical, UserMinus, Loader2, Gamepad2, Music, Video } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface Profile {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  status: string | null;
  custom_status_text?: string | null;
  custom_status_emoji?: string | null;
  custom_status_expires_at?: string | null;
}

interface FriendRequest {
  id: string;
  sender_id: string;
  receiver_id: string;
  status: string;
  sender?: Profile;
  receiver?: Profile;
}

interface Conversation {
  id: string;
  is_group: boolean;
  other_user?: Profile;
  unread_count?: number;
  friend_request_id?: string;
  last_message_at?: string;
  is_pinned?: boolean;
  muted?: boolean;
}

export default function Friends() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { onlineUsers } = useGlobalPresence();
  const [friendRequests, setFriendRequests] = useState<FriendRequest[]>([]);
  const [friends, setFriends] = useState<Conversation[]>([]);
  const [searchUsername, setSearchUsername] = useState("");
  const [loading, setLoading] = useState(false);
  const [showUnfriendDialog, setShowUnfriendDialog] = useState<Conversation | null>(null);
  const [unfriending, setUnfriending] = useState(false);
  const [addFriendDialogOpen, setAddFriendDialogOpen] = useState(false);

  useEffect(() => {
    if (!user) return;
    fetchFriendRequests();
    fetchFriends();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const fetchFriendRequests = async () => {
    if (!user) return;

    const { data, error } = await supabase
      .from("friend_requests")
      .select("*")
      .eq("status", "pending")
      .eq("receiver_id", user.id);

    if (error) {
      console.error("Error fetching friend requests:", error);
      return;
    }

    const senderIds = [...new Set((data || []).map((request) => request.sender_id))];
    const { data: senderProfiles } = senderIds.length
      ? await supabase.from("profiles").select("*").in("id", senderIds)
      : { data: [] };
    const senderById = new Map((senderProfiles || []).map((profile: Profile) => [profile.id, profile]));
    const requestsWithProfiles = (data || []).map((request) => ({
      ...request,
      sender: senderById.get(request.sender_id) ?? null,
    }));

    setFriendRequests(requestsWithProfiles);
  };

  const fetchFriends = async () => {
    if (!user) return;

    const { data, error } = await supabase.rpc("get_user_dm_list");
    if (error) {
      console.error("Error fetching friends:", error);
      return;
    }

    const mapped: Conversation[] = (data || []).map((row: {
      conversation_id: string;
      other_user_id?: string;
      other_username?: string;
      other_display_name?: string;
      other_avatar_url?: string;
      other_status?: string;
      other_custom_status_text?: string;
      other_custom_status_emoji?: string;
      other_custom_status_expires_at?: string;
      unread_count?: number;
      last_message_at?: string;
      friend_request_id?: string;
      is_pinned?: boolean;
      muted?: boolean;
    }) => ({
      id: row.conversation_id,
      is_group: false,
      unread_count: Number(row.unread_count ?? 0),
      last_message_at: row.last_message_at,
      friend_request_id: row.friend_request_id ?? undefined,
      is_pinned: !!row.is_pinned,
      muted: !!row.muted,
      other_user: row.other_user_id
        ? {
            id: row.other_user_id,
            username: row.other_username,
            display_name: row.other_display_name,
            avatar_url: row.other_avatar_url,
            status: row.other_status,
            custom_status_text: row.other_custom_status_text ?? null,
            custom_status_emoji: row.other_custom_status_emoji ?? null,
            custom_status_expires_at: row.other_custom_status_expires_at ?? null,
          }
        : undefined,
    }));

    setFriends(mapped);
  };

  const sendFriendRequest = async () => {
    if (!user || !searchUsername.trim()) return;
    setLoading(true);

    try {
      const { data: targetUser, error: findError } = await supabase
        .from("profiles")
        .select("*")
        .eq("username", searchUsername.trim())
        .single();

      if (findError || !targetUser) {
        toast({ title: "User not found", variant: "destructive" });
        return;
      }

      if (targetUser.id === user.id) {
        toast({ title: "You can't add yourself", variant: "destructive" });
        return;
      }

      const { data: existingRequest } = await supabase
        .from("friend_requests")
        .select("*")
        .or(`sender_id.eq.${targetUser.id},receiver_id.eq.${targetUser.id}`) as { data: FriendRequest[] | null };

      const blocking = existingRequest?.find(
        (r) =>
          ((r.sender_id === user.id && r.receiver_id === targetUser.id) ||
            (r.sender_id === targetUser.id && r.receiver_id === user.id)) &&
          (r.status === "pending" || r.status === "accepted"),
      );

      if (blocking) {
        toast({
          title: blocking.status === "accepted"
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
      setSearchUsername("");
      setAddFriendDialogOpen(false);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unknown error";
      toast({ title: "Error", description: message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const handleFriendRequest = async (requestId: string, accept: boolean) => {
    const { error } = await supabase
      .from("friend_requests")
      .update({ status: accept ? "accepted" : "rejected" })
      .eq("id", requestId);

    if (error) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
      return;
    }

    toast({ title: accept ? "Friend added!" : "Request declined" });
    fetchFriendRequests();
    if (accept) {
      setTimeout(fetchFriends, 500);
    }
  };

  const unfriend = async () => {
    if (!showUnfriendDialog || !user) return;
    setUnfriending(true);

    try {
      const otherId = showUnfriendDialog.other_user?.id;
      if (otherId) {
        const { error } = await supabase
          .from("friend_requests")
          .delete()
          .or(`and(sender_id.eq.${user.id},receiver_id.eq.${otherId}),and(sender_id.eq.${otherId},receiver_id.eq.${user.id})`);

        if (error) throw error;
      }

      await supabase
        .from("conversation_members")
        .delete()
        .eq("conversation_id", showUnfriendDialog.id)
        .eq("user_id", user.id);

      toast({ title: "Unfriended successfully" });
      setFriends((prev) => prev.filter((f) => f.id !== showUnfriendDialog.id));
      setShowUnfriendDialog(null);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unknown error";
      toast({ title: "Error", description: message, variant: "destructive" });
    } finally {
      setUnfriending(false);
    }
  };

  const isUserOnline = (userId: string): boolean => onlineUsers.has(userId);

  const onlineFriends = friends.filter((f) => f.other_user && isUserOnline(f.other_user.id));
  const offlineFriends = friends.filter((f) => f.other_user && !isUserOnline(f.other_user.id));

  const openChat = (conversationId: string) => {
    navigate(`/chat?c=${conversationId}`);
  };

  return (
    <div className="flex h-[100dvh] bg-background">
      {/* Left Navigation Sidebar */}
      <div className="w-[72px] flex-shrink-0 bg-sidebar-background border-r border-sidebar-border flex flex-col items-center py-3 gap-2">
        <Button
          variant="ghost"
          size="icon"
          className="h-12 w-12 rounded-2xl bg-primary text-primary-foreground"
          onClick={() => navigate("/chat")}
        >
          <UserPlus className="h-6 w-6" />
        </Button>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col bg-background overflow-hidden">
        {/* Header */}
        <div className="h-12 px-4 border-b border-border bg-sidebar-accent flex items-center">
          <h1 className="text-xl font-bold">Friends</h1>
        </div>

        {/* Tabs */}
        <Tabs defaultValue="online" className="flex-1 flex flex-col">
          <div className="px-4 pt-4">
            <TabsList className="grid w-full grid-cols-4">
              <TabsTrigger value="online">Online</TabsTrigger>
              <TabsTrigger value="all">All</TabsTrigger>
              <TabsTrigger value="pending">Pending</TabsTrigger>
              <TabsTrigger value="add">Add Friend</TabsTrigger>
            </TabsList>
          </div>

          <ScrollArea className="flex-1 px-4">
            <TabsContent value="online" className="mt-4">
              {onlineFriends.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-8">
                  No friends online
                </p>
              ) : (
                <div className="space-y-1">
                  {onlineFriends.map((friend) => (
                    <div
                      key={friend.id}
                      className="flex items-center gap-3 p-3 rounded-lg hover:bg-sidebar-accent cursor-pointer transition-colors"
                      onClick={() => openChat(friend.id)}
                    >
                      <div className="relative">
                        <Avatar className="h-12 w-12">
                          <AvatarImage src={friend.other_user?.avatar_url || undefined} />
                          <AvatarFallback>
                            {friend.other_user?.username?.[0]?.toUpperCase() || "?"}
                          </AvatarFallback>
                        </Avatar>
                        <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full bg-green-500 border-2 border-background" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-foreground">
                          {friend.other_user?.display_name || friend.other_user?.username}
                        </p>
                        <p className="text-sm text-muted-foreground">Playing a game</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="all" className="mt-4">
              <div className="space-y-1">
                {onlineFriends.length > 0 && (
                  <>
                    <p className="text-xs font-semibold text-muted-foreground uppercase mb-2">
                      Online — {onlineFriends.length}
                    </p>
                    {onlineFriends.map((friend) => (
                      <div
                        key={friend.id}
                        className="flex items-center gap-3 p-3 rounded-lg hover:bg-sidebar-accent cursor-pointer transition-colors"
                        onClick={() => openChat(friend.id)}
                      >
                        <div className="relative">
                          <Avatar className="h-12 w-12">
                            <AvatarImage src={friend.other_user?.avatar_url || undefined} />
                            <AvatarFallback>
                              {friend.other_user?.username?.[0]?.toUpperCase() || "?"}
                            </AvatarFallback>
                          </Avatar>
                          <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full bg-green-500 border-2 border-background" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-foreground">
                            {friend.other_user?.display_name || friend.other_user?.username}
                          </p>
                          <p className="text-sm text-muted-foreground">Playing a game</p>
                        </div>
                      </div>
                    ))}
                    <Separator className="my-4" />
                  </>
                )}

                {offlineFriends.length > 0 && (
                  <>
                    <p className="text-xs font-semibold text-muted-foreground uppercase mb-2">
                      Offline — {offlineFriends.length}
                    </p>
                    {offlineFriends.map((friend) => (
                      <div
                        key={friend.id}
                        className="flex items-center gap-3 p-3 rounded-lg hover:bg-sidebar-accent cursor-pointer transition-colors opacity-60"
                        onClick={() => openChat(friend.id)}
                      >
                        <div className="relative">
                          <Avatar className="h-12 w-12">
                            <AvatarImage src={friend.other_user?.avatar_url || undefined} />
                            <AvatarFallback>
                              {friend.other_user?.username?.[0]?.toUpperCase() || "?"}
                            </AvatarFallback>
                          </Avatar>
                          <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full bg-muted-foreground border-2 border-background" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-foreground">
                            {friend.other_user?.display_name || friend.other_user?.username}
                          </p>
                          <p className="text-sm text-muted-foreground">Offline</p>
                        </div>
                      </div>
                    ))}
                  </>
                )}

                {friends.length === 0 && (
                  <p className="text-sm text-muted-foreground text-center py-8">
                    No friends yet. Add some friends to get started!
                  </p>
                )}
              </div>
            </TabsContent>

            <TabsContent value="pending" className="mt-4">
              {friendRequests.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-8">
                  No pending friend requests
                </p>
              ) : (
                <div className="space-y-2">
                  {friendRequests.map((request) => (
                    <div
                      key={request.id}
                      className="flex items-center justify-between p-4 rounded-lg bg-sidebar-accent"
                    >
                      <div className="flex items-center gap-3">
                        <Avatar className="h-12 w-12">
                          <AvatarImage src={request.sender?.avatar_url || undefined} />
                          <AvatarFallback>
                            {request.sender?.username?.[0]?.toUpperCase() || "?"}
                          </AvatarFallback>
                        </Avatar>
                        <div>
                          <p className="font-medium">
                            {request.sender?.display_name || request.sender?.username}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            {request.sender?.username}
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          size="icon"
                          onClick={() => handleFriendRequest(request.id, true)}
                        >
                          <Check className="h-4 w-4" />
                        </Button>
                        <Button
                          size="icon"
                          variant="destructive"
                          onClick={() => handleFriendRequest(request.id, false)}
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="add" className="mt-4">
              <div className="max-w-md mx-auto">
                <p className="text-sm text-muted-foreground mb-4">
                  You can add friends with their username.
                </p>
                <div className="flex gap-2">
                  <Input
                    placeholder="Enter a username"
                    value={searchUsername}
                    onChange={(e) => setSearchUsername(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && sendFriendRequest()}
                  />
                  <Button onClick={sendFriendRequest} disabled={loading}>
                    {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send Request"}
                  </Button>
                </div>
              </div>
            </TabsContent>
          </ScrollArea>
        </Tabs>
      </div>

      {/* Right Sidebar - Optional */}
      <div className="w-60 flex-shrink-0 bg-sidebar-accent border-l border-sidebar-border hidden lg:block">
        <div className="p-4">
          <h2 className="text-xs font-semibold text-muted-foreground uppercase mb-4">
            Active Now
          </h2>
          {onlineFriends.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">
              No one's around to play with Wumpus.
            </p>
          ) : (
            <div className="space-y-3">
              {onlineFriends.slice(0, 5).map((friend) => (
                <div
                  key={friend.id}
                  className="flex items-center gap-3 p-2 rounded-lg hover:bg-sidebar-background cursor-pointer transition-colors"
                  onClick={() => openChat(friend.id)}
                >
                  <div className="relative">
                    <Avatar className="h-10 w-10">
                      <AvatarImage src={friend.other_user?.avatar_url || undefined} />
                      <AvatarFallback>
                        {friend.other_user?.username?.[0]?.toUpperCase() || "?"}
                      </AvatarFallback>
                    </Avatar>
                    <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-green-500 border-2 border-sidebar-accent" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">
                      {friend.other_user?.display_name || friend.other_user?.username}
                    </p>
                    <p className="text-xs text-muted-foreground">Playing a game</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Unfriend Dialog */}
      <AlertDialog open={!!showUnfriendDialog} onOpenChange={() => setShowUnfriendDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove {showUnfriendDialog?.other_user?.display_name || showUnfriendDialog?.other_user?.username}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to remove this friend? They won't be notified.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={unfriending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={unfriend}
              disabled={unfriending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {unfriending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              Remove Friend
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
