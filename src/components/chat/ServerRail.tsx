import { useEffect, useState } from "react";
import { useNavigate, useParams, useLocation } from "react-router-dom";
import { Plus, Compass, Globe, MessageSquare } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { reorderMyServers, type ServerSummary } from "@/lib/chat/servers";
import { getCachedMyServers, loadMyServers, primeMyServers } from "@/lib/chat/serverCache";
import { supabase } from "@/integrations/supabase/client";
import { CreateServerDialog } from "@/components/chat/dialogs/CreateServerDialog";
import { NotificationsBell } from "@/components/notifications/NotificationsBell";
import { JoinServerDialog } from "@/components/chat/dialogs/JoinServerDialog";
import { useSignedChatUrl } from "@/hooks/useSignedChatUrl";

interface ServerRailProps {
  selectedServerId: string | null;
  onSelectServer: (serverId: string | null) => void;
}

function ServerRailIcon({ server }: { server: ServerSummary }) {
  const signedIcon = useSignedChatUrl(server.icon_url);
  if (!server.icon_url) {
    return (
      <span className="text-lg font-bold">
        {server.name.slice(0, 2).toUpperCase()}
      </span>
    );
  }
  return (
    <Avatar className="h-12 w-12 rounded-2xl">
      {signedIcon && <AvatarImage src={signedIcon} className="object-cover" />}
      <AvatarFallback className="rounded-2xl text-sm font-bold bg-primary/20">
        {server.name.slice(0, 2).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );
}

function RailButton({
  label,
  active,
  onClick,
  children,
  badge,
  unread,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  badge?: number;
  unread?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          className={cn(
            "group relative flex items-center justify-center w-11 h-11 sm:w-12 sm:h-12 rounded-2xl transition-all duration-200",
            active
              ? "bg-primary text-primary-foreground"
              : "bg-sidebar-accent/70 text-sidebar-foreground hover:bg-primary hover:text-primary-foreground",
          )}
          aria-label={label}
        >
          <span
            className={cn(
              "absolute -left-2 top-1/2 -translate-y-1/2 w-1 rounded-r-full bg-foreground transition-all duration-200",
              active ? "h-8" : unread ? "h-5" : "h-0 group-hover:h-5",
            )}
          />
          {children}
          {badge != null && badge > 0 && (
            <span className="absolute -bottom-0.5 -right-0.5 h-4 min-w-4 px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold flex items-center justify-center">
              {badge > 99 ? "99+" : badge}
            </span>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

export function ServerRail({ selectedServerId, onSelectServer }: ServerRailProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [servers, setServers] = useState<ServerSummary[]>(() => getCachedMyServers() ?? []);
  const [showCreate, setShowCreate] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [draggedServerId, setDraggedServerId] = useState<string | null>(null);
  const params = useParams();

  const refresh = (force = false) => {
    loadMyServers(force).then(setServers).catch(() => {});
  };

  useEffect(() => {
    refresh();
  }, []);

  useEffect(() => {
    if (params.serverId) refresh();
  }, [params.serverId]);

  useEffect(() => {
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  useEffect(() => {
    const ch = supabase
      .channel("server-rail")
      .on("postgres_changes", { event: "*", schema: "public", table: "server_members" }, () => refresh())
      .on("postgres_changes", { event: "*", schema: "public", table: "servers" }, () => refresh())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);

  const goHome = () => {
    onSelectServer(null);
    navigate("/chat");
  };

  const selectServer = (serverId: string) => {
    onSelectServer(serverId);
    navigate(`/s/${serverId}`);
  };

  return (
    <div className="flex flex-col items-center gap-2.5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] w-full h-full overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <NotificationsBell />

      <RailButton
        label="Direct Messages"
        active={!selectedServerId && !params.serverId}
        onClick={goHome}
      >
        <MessageSquare className="h-6 w-6" />
      </RailButton>

      <div className="w-7 h-px bg-sidebar-border my-1" />

      {servers.map((server, idx) => {
        const mentions = server.mention_count || 0;
        const unread = server.unread_count || 0;
        return (
          <div
            key={server.id}
            draggable
            onDragStart={(e) => {
              setDraggedServerId(server.id);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", server.id);
            }}
            onDragOver={(e) => {
              if (!draggedServerId || draggedServerId === server.id) return;
              e.preventDefault();
              setServers((prev) => {
                const from = prev.findIndex((s) => s.id === draggedServerId);
                if (from < 0 || from === idx) return prev;
                const next = [...prev];
                const [moved] = next.splice(from, 1);
                next.splice(idx, 0, moved);
                return next;
              });
            }}
            onDrop={(e) => {
              e.preventDefault();
              const ids = servers.map((s) => s.id);
              void reorderMyServers(ids).catch(() => {}).finally(() => {
                setDraggedServerId(null);
                refresh(true);
              });
            }}
            onDragEnd={() => setDraggedServerId(null)}
            className={draggedServerId === server.id ? "opacity-50" : undefined}
          >
            <RailButton
              label={server.name}
              active={selectedServerId === server.id || params.serverId === server.id}
              onClick={() => selectServer(server.id)}
              badge={mentions}
              unread={mentions === 0 && unread > 0}
            >
              <ServerRailIcon server={server} />
            </RailButton>
          </div>
        );
      })}

      <RailButton label="Create a Server" onClick={() => setShowCreate(true)}>
        <Plus className="h-6 w-6" />
      </RailButton>
      <RailButton label="Join a Server" onClick={() => setShowJoin(true)}>
        <Compass className="h-6 w-6" />
      </RailButton>
      <RailButton
        label="Discover Servers"
        active={location.pathname === "/discover"}
        onClick={() => navigate("/discover")}
      >
        <Globe className="h-6 w-6" />
      </RailButton>

      <CreateServerDialog
        open={showCreate}
        onOpenChange={setShowCreate}
        onCreated={(serverId, channelId, server) => {
          if (server) {
            primeMyServers(server);
            setServers((prev) => (prev.some((s) => s.id === server.id) ? prev : [...prev, server]));
          }
          refresh(true);
          onSelectServer(serverId);
          navigate(channelId ? `/s/${serverId}?ch=${channelId}` : `/s/${serverId}`, { replace: true });
        }}
      />
      <JoinServerDialog
        open={showJoin}
        onOpenChange={setShowJoin}
        onJoined={(serverId, channelId) => {
          refresh(true);
          onSelectServer(serverId);
          navigate(channelId ? `/s/${serverId}?ch=${channelId}` : `/s/${serverId}`, { replace: true });
        }}
      />
    </div>
  );
}
