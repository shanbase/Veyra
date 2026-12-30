import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/hooks/use-toast";
import { Users, Loader2, Ban, BellOff } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";

interface ModProfile {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
}

interface ModEntry {
  rowId: string;
  profile: ModProfile;
}

export default function PrivacySettings() {
  const { user } = useAuth();
  const [allow, setAllow] = useState(true);
  const [allowMsg, setAllowMsg] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingMsg, setSavingMsg] = useState(false);
  const [blocked, setBlocked] = useState<ModEntry[]>([]);
  const [ignored, setIgnored] = useState<ModEntry[]>([]);
  const [modLoading, setModLoading] = useState(true);

  const loadModeration = async () => {
    if (!user) return;
    const [{ data: blockedRows }, { data: ignoredRows }] = await Promise.all([
      supabase.from("blocked_users").select("id, blocked_id").eq("blocker_id", user.id),
      supabase.from("ignored_users").select("id, ignored_id").eq("ignorer_id", user.id),
    ]);
    const ids = new Set<string>();
    for (const r of blockedRows ?? []) ids.add((r as any).blocked_id);
    for (const r of ignoredRows ?? []) ids.add((r as any).ignored_id);
    const profileMap = new Map<string, ModProfile>();
    if (ids.size > 0) {
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, username, display_name, avatar_url")
        .in("id", [...ids]);
      for (const p of (profiles ?? []) as ModProfile[]) profileMap.set(p.id, p);
    }
    setBlocked(
      (blockedRows ?? [])
        .map((r: any) => ({ rowId: r.id as string, profile: profileMap.get(r.blocked_id) }))
        .filter((e): e is ModEntry => Boolean(e.profile)),
    );
    setIgnored(
      (ignoredRows ?? [])
        .map((r: any) => ({ rowId: r.id as string, profile: profileMap.get(r.ignored_id) }))
        .filter((e): e is ModEntry => Boolean(e.profile)),
    );
    setModLoading(false);
  };

  useEffect(() => {
    void loadModeration();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const unblock = async (entry: ModEntry) => {
    setBlocked((prev) => prev.filter((e) => e.rowId !== entry.rowId));
    const { error } = await supabase.from("blocked_users").delete().eq("id", entry.rowId);
    if (error) {
      toast({ title: "Couldn't unblock user", description: error.message, variant: "destructive" });
      void loadModeration();
    } else {
      toast({ title: "User unblocked" });
    }
  };

  const unignore = async (entry: ModEntry) => {
    setIgnored((prev) => prev.filter((e) => e.rowId !== entry.rowId));
    const { error } = await supabase.from("ignored_users").delete().eq("id", entry.rowId);
    if (error) {
      toast({ title: "Couldn't unignore user", description: error.message, variant: "destructive" });
      void loadModeration();
    } else {
      toast({ title: "User unignored" });
    }
  };

  useEffect(() => {
    if (!user) return;
    (async () => {
      const { data } = await supabase
        .from("profiles")
        .select("allow_friend_requests, allow_message_requests")
        .eq("id", user.id)
        .maybeSingle();
      if (data) {
        setAllow((data as any).allow_friend_requests ?? true);
        setAllowMsg((data as any).allow_message_requests ?? true);
      }
      setLoading(false);
    })();
  }, [user]);

  const toggle = async (next: boolean) => {
    if (!user) return;
    setAllow(next);
    setSaving(true);
    const { error } = await supabase
      .from("profiles")
      .update({ allow_friend_requests: next } as any)
      .eq("id", user.id);
    setSaving(false);
    if (error) {
      setAllow(!next);
      toast({ title: "Couldn't update setting", description: error.message, variant: "destructive" });
      return;
    }
    toast({
      title: next ? "Friend requests enabled" : "Friend requests disabled",
      description: next
        ? "Other people can send you friend requests again."
        : "New friend requests are now blocked. Existing friends are unaffected.",
    });
  };

  const toggleMsg = async (next: boolean) => {
    if (!user) return;
    setAllowMsg(next);
    setSavingMsg(true);
    const { error } = await supabase
      .from("profiles")
      .update({ allow_message_requests: next } as any)
      .eq("id", user.id);
    setSavingMsg(false);
    if (error) {
      setAllowMsg(!next);
      toast({ title: "Couldn't update setting", description: error.message, variant: "destructive" });
      return;
    }
    toast({
      title: next ? "Message requests enabled" : "Message requests disabled",
      description: next
        ? "People who aren't your friends can message you as a request."
        : "Non-friends can no longer start a chat with you. Existing friends are unaffected.",
    });
  };

  const renderModRow = (entry: ModEntry, kind: "blocked" | "ignored") => (
    <div
      key={entry.rowId}
      className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.02] p-3 row-hover"
    >
      <Avatar className="h-9 w-9 flex-shrink-0">
        <AvatarImage src={entry.profile.avatar_url || undefined} />
        <AvatarFallback>{entry.profile.username?.[0]?.toUpperCase() || "?"}</AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">
          {entry.profile.display_name || entry.profile.username}
          <span className="ml-1.5 font-normal text-muted-foreground">@{entry.profile.username}</span>
        </p>
      </div>
      <span className="flex-shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
        {kind === "blocked" ? "Blocked" : "Ignored"}
      </span>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="flex-shrink-0"
        onClick={() => void (kind === "blocked" ? unblock(entry) : unignore(entry))}
      >
        {kind === "blocked" ? "Unblock" : "Unignore"}
      </Button>
    </div>
  );

  return (
    <>
    <Card id="settings-requests" className="glass scroll-mt-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Users className="h-5 w-5 text-brand" />
          Requests
        </CardTitle>
        <CardDescription>
          Control who can reach out to you and reduce unwanted social interactions.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-white/[0.02] p-4 row-hover">
          <div className="space-y-0.5">
            <Label htmlFor="allow-friend-requests" className="text-sm font-medium">
              Allow friend requests
            </Label>
            <p className="text-xs text-muted-foreground">
              When off, no one can send you new friend requests.
            </p>
          </div>
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : (
            <Switch
              id="allow-friend-requests"
              checked={allow}
              onCheckedChange={toggle}
              disabled={saving}
            />
          )}
        </div>

        <div className="flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-white/[0.02] p-4 row-hover">
          <div className="space-y-0.5">
            <Label htmlFor="allow-message-requests" className="text-sm font-medium">
              Allow message requests
            </Label>
            <p className="text-xs text-muted-foreground">
              When off, people who aren&apos;t your friends can&apos;t start a chat with you.
            </p>
          </div>
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : (
            <Switch
              id="allow-message-requests"
              checked={allowMsg}
              onCheckedChange={toggleMsg}
              disabled={savingMsg}
            />
          )}
        </div>
      </CardContent>
    </Card>

    <Card id="settings-blocked" className="glass scroll-mt-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Ban className="h-5 w-5" />
          Blocked &amp; Ignored Users
        </CardTitle>
        <CardDescription>
          Blocked users can&apos;t message you and their messages are hidden. Ignored users
          won&apos;t send you notifications.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {modLoading ? (
          <div className="flex items-center justify-center py-6 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : (
          <>
            <div className="space-y-2">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Ban className="h-3.5 w-3.5" /> Blocked — {blocked.length}
              </p>
              {blocked.length === 0 ? (
                <p className="text-sm text-muted-foreground">You haven&apos;t blocked anyone.</p>
              ) : (
                blocked.map((entry) => renderModRow(entry, "blocked"))
              )}
            </div>
            <div className="border-t border-white/20 pt-6 pb-1">
              <div className="space-y-2">
                <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <BellOff className="h-3.5 w-3.5" /> Ignored — {ignored.length}
                </p>
                {ignored.length === 0 ? (
                  <p className="text-sm text-muted-foreground">You haven&apos;t ignored anyone.</p>
                ) : (
                  ignored.map((entry) => renderModRow(entry, "ignored"))
                )}
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
    </>
  );
}
