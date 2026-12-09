import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Globe, Loader2, Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { useSignedChatUrl } from "@/hooks/useSignedChatUrl";
import { bannerGradientCss, joinPublicServer, listPublicServers, type PublicServer } from "@/lib/chat/servers";
import { ServerVerifiedBadge } from "@/components/chat/ServerVerifiedBadge";
import { cn } from "@/lib/utils";

function ServerIcon({ server }: { server: PublicServer }) {
  const signed = useSignedChatUrl(server.icon_url);
  if (!signed) {
    return (
      <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/20 text-xl font-bold">
        {server.name.slice(0, 2).toUpperCase()}
      </span>
    );
  }
  return (
    <Avatar className="h-16 w-16 rounded-2xl">
      <AvatarImage src={signed} className="object-cover" />
      <AvatarFallback className="rounded-2xl bg-primary/20 text-xl font-bold">
        {server.name.slice(0, 2).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );
}

function ServerBanner({ server }: { server: PublicServer }) {
  const signed = useSignedChatUrl(server.banner_url);
  if (signed) {
    return <img src={signed} alt="" className="h-full w-full object-cover" />;
  }
  if (server.banner_gradient) {
    return <div className="h-full w-full" style={{ background: bannerGradientCss(server.banner_gradient) }} />;
  }
  return <div className="h-full w-full bg-gradient-to-r from-primary/20 via-primary/10 to-transparent" />;
}

function PublicServerCard({
  server,
  onJoined,
}: {
  server: PublicServer;
  onJoined: (serverId: string) => void;
}) {
  const navigate = useNavigate();
  const [joining, setJoining] = useState(false);
  const traits = Array.isArray(server.traits) ? server.traits : [];

  const handleJoin = async () => {
    setJoining(true);
    try {
      await joinPublicServer(server.id);
      onJoined(server.id);
      navigate(`/s/${server.id}`);
    } catch (error: any) {
      toast({ title: "Couldn't join server", description: error.message, variant: "destructive" });
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="h-28 bg-sidebar-accent">
        <ServerBanner server={server} />
      </div>
      <div className="space-y-3 p-4">
        <div className="flex items-start gap-3">
          <div className="-mt-10 shrink-0 rounded-2xl ring-4 ring-card">
            <ServerIcon server={server} />
          </div>
          <div className="min-w-0 pt-1">
            <h3 className="flex items-center gap-1.5 truncate font-semibold">
              <span className="truncate">{server.name}</span>
              {server.is_verified && <ServerVerifiedBadge />}
            </h3>
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <Users className="h-3.5 w-3.5" />
              {server.member_count} {server.member_count === 1 ? "member" : "members"}
            </p>
          </div>
        </div>
        {server.description ? (
          <p className="line-clamp-2 text-sm text-muted-foreground">{server.description}</p>
        ) : null}
        {traits.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {traits.map((trait) => (
              <span
                key={trait}
                className="rounded-full bg-sidebar-accent px-2 py-0.5 text-xs text-sidebar-accent-foreground"
              >
                {trait}
              </span>
            ))}
          </div>
        ) : null}
        <Button
          className="w-full"
          variant={server.is_member ? "secondary" : "default"}
          disabled={joining}
          onClick={server.is_member ? () => navigate(`/s/${server.id}`) : () => void handleJoin()}
        >
          {joining ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {server.is_member ? "Open server" : "Join server"}
        </Button>
      </div>
    </div>
  );
}

export default function DiscoverPage() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const [servers, setServers] = useState<PublicServer[]>([]);
  const [search, setSearch] = useState("");
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      navigate("/auth?returnTo=%2Fdiscover", { replace: true });
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const rows = await listPublicServers();
        if (cancelled) return;
        setServers(rows);
        setLoadState("ready");
      } catch (error: any) {
        if (cancelled) return;
        setErrorMessage(error?.message || "Could not load public servers.");
        setLoadState("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, loading, navigate]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return servers;
    return servers.filter(
      (server) =>
        server.name.toLowerCase().includes(q) ||
        (server.description || "").toLowerCase().includes(q),
    );
  }, [servers, search]);

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => navigate("/chat")} aria-label="Back to chats">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-xl font-semibold">Discover Servers</h1>
            <p className="text-sm text-muted-foreground">Public communities anyone can join.</p>
          </div>
        </div>

        <div className="relative mt-6 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search public servers"
            className="pl-9"
          />
        </div>

        {loadState === "loading" ? (
          <div className="flex items-center justify-center py-20 text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        ) : loadState === "error" ? (
          <div className="py-20 text-center">
            <p className="text-sm text-destructive">{errorMessage}</p>
            <Button variant="secondary" className="mt-4" onClick={() => navigate("/chat")}>
              Go to chats
            </Button>
          </div>
        ) : visible.length === 0 ? (
          <div className="py-20 text-center text-muted-foreground">
            <Globe className="mx-auto h-10 w-10 opacity-50" />
            <p className="mt-3 text-sm">
              {servers.length === 0
                ? "No public servers yet. Server owners can make a server public in Server Settings."
                : "No public servers match your search."}
            </p>
          </div>
        ) : (
          <div className={cn("mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3")}>
            {visible.map((server) => (
              <PublicServerCard
                key={server.id}
                server={server}
                onJoined={(serverId) =>
                  setServers((prev) =>
                    prev.map((row) =>
                      row.id === serverId ? { ...row, is_member: true, member_count: row.member_count + 1 } : row,
                    ),
                  )
                }
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
