import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useSignedChatUrl } from "@/hooks/useSignedChatUrl";
import { listMyServers, type ServerSummary } from "@/lib/chat/servers";
import { ServerTagPill } from "@/components/chat/ServerTagPill";
import { toast } from "@/hooks/use-toast";
import { Check, Loader2, Search, Tag } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

function ServerIcon({ server }: { server: ServerSummary }) {
  const signed = useSignedChatUrl(server.icon_url);
  return (
    <Avatar className="h-9 w-9 flex-shrink-0 rounded-lg">
      {signed && <AvatarImage src={signed} />}
      <AvatarFallback className="rounded-lg">
        {server.name?.[0]?.toUpperCase() || "?"}
      </AvatarFallback>
    </Avatar>
  );
}

/** Lets a member pick which server's tag (if any) shows next to their name. */
export function ServerTagPicker({ onTagChange }: { onTagChange?: (info: { name: string; badge: string | null; color: string | null } | null) => void }) {
  const { user } = useAuth();
  const [servers, setServers] = useState<ServerSummary[]>([]);
  const [tagServerId, setTagServerId] = useState<string | null>(null);
  const [tagQuery, setTagQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      const [serverList, profileRes] = await Promise.all([
        listMyServers().catch(() => [] as ServerSummary[]),
        supabase.from("profiles").select("tag_server_id").eq("id", user.id).maybeSingle(),
      ]);
      if (cancelled) return;
      setServers(serverList);
      const initialTagId = (profileRes.data as any)?.tag_server_id ?? null;
      setTagServerId(initialTagId);
      const tagged = serverList.find((s) => s.id === initialTagId);
      onTagChange?.(tagged?.tag_name ? { name: tagged.tag_name, badge: tagged.tag_badge ?? null, color: tagged.tag_color ?? null } : null);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const choose = async (serverId: string | null) => {
    if (!user || saving || serverId === tagServerId) return;
    const previous = tagServerId;
    setTagServerId(serverId);
    setSaving(true);
    const { error } = await supabase
      .from("profiles")
      .update({ tag_server_id: serverId } as any)
      .eq("id", user.id);
    setSaving(false);
    if (error) {
      setTagServerId(previous);
      toast({ title: "Couldn't update server tag", description: error.message, variant: "destructive" });
      return;
    }
    const tagged = servers.find((s) => s.id === serverId);
    onTagChange?.(tagged?.tag_name ? { name: tagged.tag_name, badge: tagged.tag_badge ?? null, color: tagged.tag_color ?? null } : null);
    toast({ title: serverId ? "Server tag applied" : "Server tag removed" });
  };

  return (
    <Card className="glass flex h-full flex-col">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Tag className="h-5 w-5 text-brand" />
          Server Tags
        </CardTitle>
        <CardDescription>
          Pick one tag from a server you&apos;re in to display next to your name in chats, member
          lists, and your profile. Servers without a tag yet can add one in Server Settings.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">
        {loading ? (
          <div className="flex items-center justify-center py-6 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : servers.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            You&apos;re not in any servers yet.
          </p>
        ) : (
          <div className="space-y-3">
            {(() => {
              const current = servers.find((s) => s.id === tagServerId);
              return (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Currently showing</span>
                  {current?.tag_name ? (
                    <>
                      <ServerTagPill badge={current.tag_badge} name={current.tag_name} color={current.tag_color} />
                      <span className="text-sm text-muted-foreground">from {current.name}</span>
                    </>
                  ) : (
                    <span className="text-sm text-muted-foreground">No tag — your name shows plain.</span>
                  )}
                </div>
              );
            })()}
            <div className="border-t border-white/20 pt-3 pb-1">
              {servers.length > 3 && (
                <div className="relative mb-3">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={tagQuery}
                    onChange={(e) => setTagQuery(e.target.value)}
                    placeholder="Search your servers…"
                    className="pl-9"
                    aria-label="Search servers for a tag"
                  />
                </div>
              )}
              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void choose(null)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors",
                    !tagServerId ? "border-brand/60 bg-brand/5" : "border-white/10",
                  )}
                >
                  <span className="flex-1 text-sm font-medium">No tag</span>
                  {!tagServerId && <Check className="h-4 w-4 text-brand" />}
                </button>
                {servers
                  .filter((server) => !tagQuery.trim() || server.name.toLowerCase().includes(tagQuery.trim().toLowerCase()))
                  .map((server) => {
                  const selected = tagServerId === server.id;
                  const hasTag = !!server.tag_name;
                  return (
                    <button
                      key={server.id}
                      type="button"
                      disabled={saving || !hasTag}
                      onClick={() => void choose(server.id)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors row-hover",
                        hasTag ? "hover:bg-white/[0.03]" : "cursor-default opacity-60",
                        selected ? "border-brand/60 bg-brand/5" : "border-white/10",
                      )}
                    >
                      <ServerIcon server={server} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{server.name}</span>
                        {!hasTag && (
                          <span className="block truncate text-xs text-muted-foreground">
                            No tag yet — the server owner can add one in Server Settings
                          </span>
                        )}
                      </span>
                      {hasTag && (
                        <ServerTagPill badge={server.tag_badge} name={server.tag_name} color={server.tag_color} />
                      )}
                      {selected && <Check className="h-4 w-4 flex-shrink-0 text-brand" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
