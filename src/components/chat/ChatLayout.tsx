import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useIsMobile } from "@/hooks/use-mobile";
import { FriendsList } from "@/components/chat/FriendsList";
import { ServerRail } from "@/components/chat/ServerRail";
import { ServerSidebar } from "@/components/chat/ServerSidebar";
import { ServerMembersPanel } from "@/components/chat/ServerMembersPanel";
import { ChatView } from "@/components/chat/ChatView";
import { registerNativePush } from "@/lib/api/pushNotifications";
import { useServerBundle } from "@/hooks/useServerBundle";
import {
  getLastChannelId, pickServerLandingChannel, setLastChannelId, visibleServerChannels,
} from "@/lib/chat/lastChannel";
import { BootScreen } from "@/components/BootScreen";
import UsernameSetupGate from "@/components/UsernameSetupGate";

type ActivePane = "global" | "announcements" | "dm" | "server" | "list";

export default function ChatLayout() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const isMobile = useIsMobile();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) navigate("/auth");
  }, [user, loading, navigate]);

  // Register for native push (FCM on Android) once signed in.
  useEffect(() => {
    if (user?.id) void registerNativePush(user.id);
  }, [user?.id]);

  // Lock body scroll while inside the chat shell so only the message list scrolls.
  useEffect(() => {
    document.body.classList.add("chat-locked");
    return () => document.body.classList.remove("chat-locked");
  }, []);

  const path = location.pathname;
  const conversationId = searchParams.get("c");
  const serverId = params.serverId || null;
  const channelId = searchParams.get("ch");

  const active: ActivePane = path.startsWith("/global-chat")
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

  // Persist last selected DM so ChatView stays mounted when toggling between channels
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    conversationId,
  );
  useEffect(() => {
    if (conversationId && conversationId !== activeConversationId) {
      setActiveConversationId(conversationId);
    }
  }, [conversationId, activeConversationId]);

  // Server landing: entering a server (rail click, invite, settings back,
  // deep link — anything landing on /s/:serverId with no ?ch=) goes straight
  // to the channel you left off in, Discord-style. Fallback chain lives in
  // pickServerLandingChannel (remembered → #general → first visible).
  // entryResolvedFor marks this mount's entry as done so clearing ?ch=
  // mid-session (mobile back button, channel delete) stays on the list
  // instead of bouncing straight back into a channel; leaving and
  // re-entering the server remounts/resets it via the serverId change.
  const { bundle: serverBundle } = useServerBundle(serverId);
  const entryResolvedForRef = useRef<string | null>(null);
  const invalidRedirectForRef = useRef<string | null>(null);

  // Remember the open channel per server (per user) on every switch.
  useEffect(() => {
    if (serverId && channelId && user?.id) {
      setLastChannelId(user.id, serverId, channelId);
    }
  }, [serverId, channelId, user?.id]);

  useEffect(() => {
    if (!serverId || !user?.id) return;

    if (channelId) {
      entryResolvedForRef.current = serverId;
      // Stale/deleted/hidden channel in the URL (or a remembered id whose
      // channel vanished): once the bundle is known, fall back instead of
      // rendering a dead pane. Guarded per channel id so a bundle refresh
      // cannot loop this.
      if (serverBundle && invalidRedirectForRef.current !== `${serverId}:${channelId}`) {
        const visible = visibleServerChannels(serverBundle.channels);
        if (visible.length > 0 && !visible.some((c) => c.id === channelId)) {
          invalidRedirectForRef.current = `${serverId}:${channelId}`;
          const target = pickServerLandingChannel(
            serverBundle.channels,
            getLastChannelId(user.id, serverId),
          );
          if (target && target.id !== channelId) {
            setSearchParams({ ch: target.id }, { replace: true });
          }
        }
      }
      return;
    }

    if (entryResolvedForRef.current === serverId) return;
    if (!serverBundle) return; // wait for channels; sidebar/members load meanwhile
    entryResolvedForRef.current = serverId;
    const target = pickServerLandingChannel(
      serverBundle.channels,
      getLastChannelId(user.id, serverId),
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
            onOpenServerNav={isMobile ? () => setMobileNavOpen(true) : undefined}
          />
        </div>
      )}
    </>
  );

  const sidebar = serverId ? (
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
      {/* First-login username gate — lives here so every chat route
          (/chat, /global-chat, /announcements) is covered, not just "/". */}
      <UsernameSetupGate />
      {isMobile ? (
        <div className="h-[100dvh] flex flex-col">
          {active === "list" ? (
            // Channel/DM list: slim server rail + the list pane (servers show
            // ServerSidebar, everything else shows FriendsList)
            <div className="flex-1 min-h-0 flex">
              <div className="w-[72px] flex-shrink-0 overflow-hidden bg-sidebar border-r border-sidebar-border pt-[env(safe-area-inset-top)]">
                <ServerRail selectedServerId={serverId} onSelectServer={() => {}} />
              </div>
              <div className="flex-1 min-w-0">
                {serverId ? (
                  <ServerSidebar serverId={serverId} selectedChannelId={channelId} onSelectChannel={handleSelectChannel} />
                ) : (
                  sidebar
                )}
              </div>
            </div>
          ) : (
            <div className="flex-1 min-h-0 relative">
              {channelPanes}
              {/* Discord-style channel drawer for server channels on mobile */}
              {serverId && channelId && mobileNavOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40 bg-black/60 animate-in fade-in-0 duration-200"
                    onClick={() => setMobileNavOpen(false)}
                  />
                  <div className="fixed inset-y-0 left-0 z-50 w-[280px] max-w-[85vw] bg-sidebar border-r border-sidebar-border shadow-xl animate-in slide-in-from-left duration-200 flex flex-col pt-[env(safe-area-inset-top)]">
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
          <div className="w-[72px] flex-shrink-0 float-panel overflow-hidden">
            <ServerRail selectedServerId={serverId} onSelectServer={() => {}} />
          </div>
          <div className="w-60 flex-shrink-0 float-panel overflow-hidden">
            {sidebar}
          </div>
          <div className="flex-1 min-w-0 flex">
            <div className="flex-1 min-w-0 relative float-panel overflow-hidden">
              {active === "list" && (
                <div className="flex h-full items-center justify-center">
                  <p className="text-lg text-muted-foreground">
                    {serverId ? "Pick a channel to start chatting" : "Select a conversation to start chatting"}
                  </p>
                </div>
              )}
              {channelPanes}
            </div>
            {/* Members always load for a server, even before a channel is
                picked/open (entry redirect still resolving, empty server). */}
            {serverId && (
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
