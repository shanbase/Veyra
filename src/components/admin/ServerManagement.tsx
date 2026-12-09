import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { toast } from "@/hooks/use-toast";
import { BadgeCheck, Globe, Lock, Search, ShieldCheck, Users } from "lucide-react";
import { useSignedChatUrl } from "@/hooks/useSignedChatUrl";
import { ServerVerifiedBadge } from "@/components/chat/ServerVerifiedBadge";

interface AdminServer {
  id: string;
  name: string;
  icon_url: string | null;
  is_public: boolean;
  is_verified: boolean;
  created_at: string;
  member_count: number;
}

function ServerIcon({ server }: { server: AdminServer }) {
  const signed = useSignedChatUrl(server.icon_url);
  return (
    <Avatar className="h-10 w-10 flex-shrink-0 rounded-xl">
      {signed && <AvatarImage src={signed} className="object-cover" />}
      <AvatarFallback className="rounded-xl bg-primary/20 font-bold">
        {server.name?.slice(0, 2).toUpperCase() || "?"}
      </AvatarFallback>
    </Avatar>
  );
}

export function ServerManagement() {
  const [servers, setServers] = useState<AdminServer[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase.rpc("get_admin_servers");
      if (cancelled) return;
      if (error) {
        console.error("Error fetching admin servers:", error);
        toast({ title: "Could not load servers", description: error.message, variant: "destructive" });
      } else {
        setServers((data as unknown as AdminServer[]) || []);
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = useMemo(
    () =>
      servers.filter(
        (s) => !query.trim() || s.name.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    [servers, query],
  );

  const verifiedCount = servers.filter((s) => s.is_verified).length;

  const toggleVerified = async (server: AdminServer) => {
    const next = !server.is_verified;
    setBusyId(server.id);
    setServers((prev) => prev.map((s) => (s.id === server.id ? { ...s, is_verified: next } : s)));
    const { error } = await supabase.rpc("admin_set_server_verified", {
      _server_id: server.id,
      _verified: next,
    });
    setBusyId(null);
    if (error) {
      setServers((prev) => prev.map((s) => (s.id === server.id ? { ...s, is_verified: server.is_verified } : s)));
      toast({ title: "Could not update verification", description: error.message, variant: "destructive" });
      return;
    }
    toast({
      title: next ? `${server.name} is now verified` : `${server.name} verification removed`,
    });
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BadgeCheck className="h-5 w-5 text-sky-500" />
            Verified servers
          </CardTitle>
          <CardDescription>
            Verified servers show a blue checkmark next to their name in the sidebar, Discover, and
            server settings. {verifiedCount} of {servers.length} servers verified.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search servers by name…"
              className="pl-9"
              aria-label="Search servers"
            />
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <div className="space-y-2">
          {[...Array(6)].map((_, i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">
            {servers.length === 0 ? "No servers exist yet." : "No servers match that search."}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {filtered.map((server) => (
            <div
              key={server.id}
              className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5 transition-colors hover:bg-muted/40"
            >
              <ServerIcon server={server} />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 font-medium">
                  <span className="truncate">{server.name}</span>
                  {server.is_verified && <ServerVerifiedBadge />}
                </p>
                <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-3.5 w-3.5" /> {server.member_count} members
                  </span>
                  <span className="inline-flex items-center gap-1">
                    {server.is_public ? <Globe className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                    {server.is_public ? "Public" : "Private"}
                  </span>
                  <span>Created {new Date(server.created_at).toLocaleDateString()}</span>
                </p>
              </div>
              <Badge variant={server.is_verified ? "default" : "outline"}>
                {server.is_verified ? "Verified" : "Unverified"}
              </Badge>
              <Button
                size="sm"
                variant={server.is_verified ? "outline" : "default"}
                disabled={busyId === server.id}
                onClick={() => void toggleVerified(server)}
              >
                <ShieldCheck className="mr-1.5 h-4 w-4" />
                {busyId === server.id ? "Saving…" : server.is_verified ? "Unverify" : "Verify"}
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
