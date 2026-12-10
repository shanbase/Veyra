import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useIsMobile } from "@/hooks/use-mobile";
import { FriendsList } from "@/components/chat/FriendsList";
import { ServerRail } from "@/components/chat/ServerRail";
import { ServerSidebar } from "@/components/chat/ServerSidebar";
import { SERVERS_ENABLED } from "@/lib/chat/servers";
import { ServerMembersPanel } from "@/components/chat/ServerMembersPanel";
import { ChatView } from "@/components/chat/ChatView";
import FriendsPage from "@/pages/Friends";
import MessageRequestsPage from "@/pages/MessageRequests";
import { registerNativePush } from "@/lib/api/pushNotifications";
import { useServerBundle } from "@/hooks/useServerBundle";
import {
  getLastChannelId, pickServerLandingChannel, setLastChannelId, visibleServerChannels,
} from "@/lib/chat/lastChannel";
import { setLastChannel } from "@/lib/chat/servers";
import { getCachedMyServers } from "@/lib/chat/serverCache";
import { BootScreen } from "@/components/BootScreen";
import UsernameSetupGate from "@/components/UsernameSetupGate";

type ActivePane = "global" | "announcements" | "dm" | "server" | "list" | "friends" | "requests";

export default function ChatLayout() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const isMobile = useIsMobile();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [vvHeight, setVvHeight] = useState<number | null>(null);

  // Track the visual viewport on mobile so the layout shrinks with the
  // on-screen keyboard instead of hiding the composer behind it (iOS Safari
  // does not shrink 100dvh for the keyboard).
  useEffect(() => {
    if (!isMobile || !window.visualViewport) return;
    const vv = window.visualViewport;
    const update = () => setVvHeight(vv.height);
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, [isMobile]);

  useEffect(() => {
    if (!loading && !user) navigate("/auth");
  }, [user, loading, navigate]);

  useEffect(() => {
    if (user?.id) void registerNativePush(user.id);
  }, [user?.id]);

  useEffect(() => {
    document.body.classList.add("chat-locked");
    return () => document.body.classList.remove("chat-locked");
  }, []);

  const path = location.pathname;
  const conversationId = searchParams.get("c");
  const serverId = params.serverId || null;
  const channelId = searchParams.get("ch");

  const active: ActivePane = path.startsWith("/friends")
    ? "friends"
    : path.startsWith("/message-requests")
    ? "requests"
    : path.startsWith("/global-chat")
    ? "global"
    : path.startsWith("/announcements")
    ? "announcements"
    : serverId
    ? channelId
      ? "server"
      : "list"
    : conversationId
    ? "dm"
    : "list";

  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    conversationId,
  );
  useEffect(() => {
    if (conversationId && conversationId !== activeConversationId) {
      setActiveConversationId(conversationId);
    }
  }, [conversationId, activeConversationId]);

  const { bundle: serverBundle } = useServerBundle(serverId);
  const entryResolvedForRef = useRef<string | null>(null);
  const invalidRedirectForRef = useRef<string | null>(null);

  useEffect(() => {
    if (serverId && channelId && user?.id) {
      setLastChannelId(user.id, serverId, channelId);
      void setLastChannel(serverId, channelId).catch(() => { void 0; });
    }
  }, [serverId, channelId, user?.id]);

  useEffect(() => {
    const handler = (e: Event) => {
      const id = (e as CustomEvent).detail?.channelId as string | undefined;
      if (id && serverId) setSearchParams({ ch: id }, { replace: true });
    };
    window.addEventListener("veyra:open-channel", handler);
    return () => window.removeEventListener("veyra:open-channel", handler);
  }, [serverId, setSearchParams]);

  useEffect(() => {
    const handler = (e: Event) => {
      const url = (e as CustomEvent).detail?.url as string | undefined;
      if (url) navigate(url);
    };
    window.addEventListener("veyra:push-open", handler);
    return () => window.removeEventListener("veyra:push-open", handler);
  }, [navigate]);

  useEffect(() => {
    if (!serverId || !user?.id) return;

    if (channelId) {
      entryResolvedForRef.current = serverId;
      if (serverBundle && invalidRedirectForRef.current !== `${serverId}:${channelId}`) {
        const visible = visibleServerChannels(serverBundle.channels);
        if (visible.length > 0 && !visible.some((c) => c.id === channelId)) {
          invalidRedirectForRef.current = `${serverId}:${channelId}`;
          const target = pickServerLandingChannel(
            serverBundle.channels,
            getLastChannelId(user.id, serverId),
            getCachedMyServers()?.find((s) => s.id === serverId)?.last_channel_id ?? null,
          );
          if (target && target.id !== channelId) {
            setSearchParams({ ch: target.id }, { replace: true });
          }
        }
      }
      return;
    }

    if (entryResolvedForRef.current === serverId) return;
    if (!serverBundle) return;
    entryResolvedForRef.current = serverId;
    const target = pickServerLandingChannel(
      serverBundle.channels,
      getLastChannelId(user.id, serverId),
            getCachedMyServers()?.find((s) => s.id === serverId)?.last_channel_id ?? null,
    );
    if (target) {
      setSearchParams({ ch: target.id }, { replace: true });
    }
  }, [serverId, channelId, user?.id, serverBundle, setSearchParams]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      const removedConvId = detail.conversationId as string | null | undefined;
      if (removedConvId && removedConvId === activeConversationId) {
        setActiveConversationId(null);
        if (path === "/chat") {
          setSearchParams({}, { replace: true });
        } else {
          navigate("/chat");
        }
      }
    };
    window.addEventListener("friend-removed", handler);
    return () => window.removeEventListener("friend-removed", handler);
  }, [activeConversationId, path, navigate, setSearchParams]);

  const handleSelectConversation = (id: string) => {
    if (path !== "/chat") {
      navigate(`/chat?c=${id}`);
    } else {
      setSearchParams({ c: id }, { replace: true });
    }
  };

  const handleSelectChannel = (id: string) => {
    if (!serverId) return;
    if (searchParams.get("ch") === id) return;
    setSearchParams({ ch: id }, { replace: true });
  };

  const handleBack = () => {
    if (serverId) {
      setSearchParams({}, { replace: true });
      return;
    }
    if (path === "/chat") {
      setSearchParams({}, { replace: true });
    } else {
      navigate("/chat");
    }
  };

  if (loading || !user) {
    return <BootScreen />;
  }

  const channelPanes = (
    <>
      <div className={`h-full ${active === "global" ? "block" : "hidden"}`}>
        <ChatView
          channel="global"
          isActive={active === "global"}
          isMobile={isMobile}
          onBack={isMobile ? handleBack : undefined}
        />
      </div>
      <div className={`h-full ${active === "announcements" ? "block" : "hidden"}`}>
        <ChatView
          channel="announcements"
          isActive={active === "announcements"}
          isMobile={isMobile}
          onBack={isMobile ? handleBack : undefined}
        />
      </div>
      {activeConversationId && (
        <div className={`h-full ${active === "dm" ? "block" : "hidden"}`}>
          <ChatView
            key={activeConversationId}
            conversationId={activeConversationId}
            isActive={active === "dm"}
            isMobile={isMobile}
            onBack={isMobile ? handleBack : undefined}
          />
        </div>
      )}
      {serverId && channelId && (
        <div className={`h-full ${active === "server" ? "block" : "hidden"}`}>
          <ChatView
            key={channelId}
            conversationId={channelId}
            isActive={active === "server"}
            isMobile={isMobile}
            onBack={isMobile ? handleBack : undefined}
            onOpenServerNav={isMobile && SERVERS_ENABLED ? () => setMobileNavOpen(true) : undefined}
          />
        </div>
      )}
    </>
  );

  const sidebar = serverId && SERVERS_ENABLED ? (
    <ServerSidebar
      serverId={serverId}
      selectedChannelId={channelId}
      onSelectChannel={handleSelectChannel}
    />
  ) : (
    <FriendsList
      onSelectConversation={handleSelectConversation}
      selectedConversationId={active === "dm" ? activeConversationId : null}
    />
  );

  return (
    <>
      <UsernameSetupGate />
      {isMobile ? (
        <div
          className="h-[100dvh] flex flex-col"
          style={vvHeight ? { height: vvHeight } : undefined}
        >
          {active === "friends" || active === "requests" ? (
            <div className="flex-1 min-h-0 relative pt-[env(safe-area-inset-top)]">
              {active === "friends" ? (
                <FriendsPage onBack={handleBack} />
              ) : (
                <MessageRequestsPage onBack={handleBack} />
              )}
            </div>
          ) : active === "list" ? (
            <div className="flex-1 min-h-0 flex">
              {SERVERS_ENABLED && (
                <div className="w-[72px] flex-shrink-0 overflow-hidden bg-sidebar border-r border-sidebar-border pt-[env(safe-area-inset-top)]">
                  <ServerRail selectedServerId={serverId} onSelectServer={() => {}} />
                </div>
              )}
              <div className="flex-1 min-w-0">
                {serverId && SERVERS_ENABLED ? (
                  <ServerSidebar serverId={serverId} selectedChannelId={channelId} onSelectChannel={handleSelectChannel} />
                ) : (
                  sidebar
                )}
              </div>
            </div>
          ) : (
            <div className="flex-1 min-h-0 relative">
              {channelPanes}
              {SERVERS_ENABLED && serverId && channelId && mobileNavOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40 bg-black/60 animate-in fade-in-0 duration-200"
                    onClick={() => setMobileNavOpen(false)}
                  />
                  <div className="fixed inset-y-0 left-0 z-50 w-[312px] max-w-[92vw] bg-sidebar border-r border-sidebar-border shadow-xl animate-in slide-in-from-left duration-200 flex pt-[env(safe-area-inset-top)]">
                    <div className="w-[72px] flex-shrink-0 overflow-hidden border-r border-sidebar-border">
                      <ServerRail selectedServerId={serverId} onSelectServer={() => {}} />
                    </div>
                    <ServerSidebar
                      serverId={serverId}
                      selectedChannelId={channelId}
                      onSelectChannel={(id) => {
                        handleSelectChannel(id);
                        setMobileNavOpen(false);
                      }}
                    />
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex h-[100dvh] gap-3 p-3 bg-background">
          {SERVERS_ENABLED && (
            <div className="w-[72px] flex-shrink-0 float-panel overflow-hidden">
              <ServerRail selectedServerId={serverId} onSelectServer={() => {}} />
            </div>
          )}
          <div className="w-60 flex-shrink-0 float-panel overflow-hidden">
            {sidebar}
          </div>
          <div className="flex-1 min-w-0 flex">
            <div className="flex-1 min-w-0 relative float-panel overflow-hidden">
              {active === "friends" && <FriendsPage />}
              {active === "requests" && <MessageRequestsPage />}
              {active === "list" && (
                <div className="flex h-full items-center justify-center">
                  <p className="text-lg text-muted-foreground">
                    {serverId ? "Pick a channel to start chatting" : "Select a conversation to start chatting"}
                  </p>
                </div>
              )}
              {channelPanes}
            </div>
            {SERVERS_ENABLED && serverId && (
              <div className="float-panel overflow-hidden flex-shrink-0">
                <ServerMembersPanel serverId={serverId} />
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
