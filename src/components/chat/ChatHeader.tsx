import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  ArrowLeft, Bell, BellOff, Pin, Users as UsersIcon, Settings as SettingsIcon, Hash, PanelLeft, Phone, Video,
} from "lucide-react";
import { ChatSearch } from "./ChatSearch";
import { MessageMarkdown } from "./messages/MessageMarkdown";
import { GroupAvatar } from "./GroupAvatar";
import { messageMentionsMe } from "@/lib/chat/mentions";
import { isStatusActive } from "@/lib/chat/customStatus";
import type { Message, Profile } from "./messages/types";

interface ChatHeaderProps {
  isMobile: boolean;
  onBack?: () => void;
  onOpenServerNav?: () => void;
  isDM: boolean;
  isGroupConv: boolean;
  isAnnouncements: boolean;
  isGlobal: boolean;
  channelTitle: string | null;
  userId?: string;
  otherUser: Profile | null;
  groupMembers: Profile[];
  groupInfo: { name: string | null; my_role: "owner" | "admin" | "member" | null };
  isServerChannel?: boolean;
  channelTopic?: string | null;
  typingUsers: Set<string>;
  typingLabel?: string | null;
  isOtherUserTyping: boolean;
  messages: Message[];
  pinnedMessages: Message[];
  myUsername: string | null;
  myRoleIds?: string[];
  mentionRoles?: Record<string, { name: string; color?: string | null }>;
  mentionChannels?: Record<string, string>;
  onChannelClick?: (channelId: string) => void;
  muted: boolean;
  onToggleMute: () => void;
  onOpenGroupSettings: () => void;
  onOpenProfile: (userId: string) => void;
  onJumpToMessage: (messageId: string) => void;
  onStartCall?: (video: boolean) => void;
  callActive?: boolean;
}

export function ChatHeader({
  isMobile,
  onBack,
  onOpenServerNav,
  isDM,
  isGroupConv,
  isAnnouncements,
  isGlobal,
  channelTitle,
  userId,
  otherUser,
  groupMembers,
  groupInfo,
  isServerChannel,
  channelTopic,
  typingUsers,
  typingLabel,
  isOtherUserTyping,
  messages,
  pinnedMessages,
  myUsername,
  myRoleIds,
  mentionRoles,
  mentionChannels,
  onChannelClick,
  muted,
  onToggleMute,
  onOpenGroupSettings,
  onOpenProfile,
  onJumpToMessage,
  onStartCall,
  callActive,
}: ChatHeaderProps) {
  return (
    <div className="mx-2 mt-[max(0.5rem,env(safe-area-inset-top))] mb-0 p-2 sm:m-3 sm:mb-0 sm:p-3 rounded-2xl border border-border/60 bg-card/60 backdrop-blur-xl shadow-[0_4px_20px_-8px_hsl(var(--foreground)/0.15)] flex items-center gap-2 sm:gap-3 flex-shrink-0">
      {isMobile && isServerChannel && onOpenServerNav && (
        <Button variant="ghost" size="icon" onClick={onOpenServerNav} className="h-10 w-10 -ml-1 flex-shrink-0" aria-label="Channel list">
          <PanelLeft className="h-5 w-5" />
        </Button>
      )}
      {isMobile && onBack && (
        <Button variant="ghost" size="icon" onClick={onBack} className="h-10 w-10 -ml-1 flex-shrink-0" aria-label="Back">
          <ArrowLeft className="h-5 w-5" />
        </Button>
      )}
      {isServerChannel ? (
        <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0">
          <div className="h-8 w-8 sm:h-10 sm:w-10 rounded-full bg-primary/15 flex items-center justify-center flex-shrink-0">
            <Hash className="h-4 w-4 sm:h-5 sm:w-5 text-primary" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-semibold truncate">#{groupInfo.name || "channel"}</p>
            {typingLabel ? (
              <p className="text-xs text-primary animate-pulse truncate">{typingLabel}</p>
            ) : (
              <p className="text-xs text-muted-foreground truncate">
                {channelTopic || `${groupMembers.length} members`}
              </p>
            )}
          </div>
        </div>
      ) : isDM && isGroupConv ? (
        <button
          type="button"
          onClick={onOpenGroupSettings}
          className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 text-left rounded-md -mx-1 px-1 py-1 hover:bg-muted/50 transition-colors"
          title="Group settings"
        >
          <GroupAvatar
            members={groupMembers.map((m) => ({
              id: m.id,
              username: m.username,
              display_name: m.display_name,
              avatar_url: m.avatar_url,
            }))}
            name={groupInfo.name}
            size="md"
          />
          <div className="flex-1 min-w-0">
            <p className="font-semibold truncate">
              {groupInfo.name && groupInfo.name.trim().length > 0
                ? groupInfo.name
                : groupMembers
                    .filter((m) => m.id !== userId)
                    .map((m) => m.display_name || m.username)
                    .slice(0, 3)
                    .join(", ") || "Group"}
            </p>
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <UsersIcon className="h-3 w-3" />
              {groupMembers.length} {groupMembers.length === 1 ? "member" : "members"}
              {(() => {
                const otherTyping = Array.from(typingUsers).filter((id) => id !== userId);
                if (otherTyping.length === 0) return null;
                const typer = groupMembers.find((m) => m.id === otherTyping[0]);
                const name = typer?.display_name || typer?.username || "Someone";
                return (
                  <span className="ml-2 text-primary animate-pulse">
                    {otherTyping.length > 1 ? "several typing..." : `${name} typing...`}
                  </span>
                );
              })()}
            </p>
          </div>
          <SettingsIcon className="h-4 w-4 text-muted-foreground flex-shrink-0" />
        </button>
      ) : isDM ? (
        <button
          type="button"
          onClick={() => otherUser && onOpenProfile(otherUser.id)}
          className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 text-left rounded-md -mx-1 px-1 py-1 hover:bg-muted/50 transition-colors"
        >
          <Avatar className="h-8 w-8 sm:h-10 sm:w-10">
            <AvatarImage src={otherUser?.avatar_url || undefined} />
            <AvatarFallback>{otherUser?.username?.[0]?.toUpperCase() || "?"}</AvatarFallback>
          </Avatar>
          <div className="flex-1 min-w-0">
            <p className="font-semibold truncate">
              {otherUser?.display_name || otherUser?.username || "Unknown"}
            </p>
            {isOtherUserTyping ? (
              <p className="text-xs text-primary animate-pulse">typing...</p>
            ) : isStatusActive(otherUser) ? (
              <p className="text-xs text-muted-foreground truncate">
                {otherUser?.custom_status_emoji ? `${otherUser.custom_status_emoji} ` : ""}
                {otherUser?.custom_status_text}
              </p>
            ) : null}
          </div>
        </button>

      ) : (
        <div className="flex-1 min-w-0">
          <p className="font-semibold truncate">{channelTitle}</p>
          {typingLabel && (
            <p className="text-xs text-primary animate-pulse truncate">{typingLabel}</p>
          )}
        </div>
      )}
      {isDM && onStartCall && (
        <>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onStartCall(false)}
            disabled={callActive}
            title={callActive ? "Already in a call" : "Voice call"}
            aria-label="Start voice call"
          >
            <Phone className="h-5 w-5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onStartCall(true)}
            disabled={callActive}
            title={callActive ? "Already in a call" : "Video call"}
            aria-label="Start video call"
          >
            <Video className="h-5 w-5" />
          </Button>
        </>
      )}
      <ChatSearch messages={messages} onJump={onJumpToMessage} currentUserId={userId} />
      {!isAnnouncements && (isDM || isGlobal) && (
        <Button
          variant="ghost"
          size="icon"
          onClick={() => void onToggleMute()}
          title={muted ? "Unmute notifications" : "Mute notifications"}
        >
          {muted ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
        </Button>
      )}
      {(() => {
        const mentionMsgs = messages.filter(
          (m) =>
            m.sender_id !== userId &&
            messageMentionsMe(m.content, myUsername, myRoleIds),
        );
        if (mentionMsgs.length === 0) return null;
        return (
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="relative"
                title={`Mentions (${mentionMsgs.length})`}
              >
                <span className="text-sm font-semibold">@</span>
                <span className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full bg-destructive ring-2 ring-background" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 p-0">
              <div className="px-3 py-2 border-b text-sm font-semibold flex items-center gap-2">
                <span className="text-destructive">@</span> Mentions ({mentionMsgs.length})
              </div>
              <div className="p-2 space-y-2 max-h-[60vh] overflow-y-auto">
                {mentionMsgs.slice().reverse().map((msg) => (
                  <div
                    key={msg.id}
                    className="text-sm bg-muted/50 rounded px-3 py-2 hover:bg-muted transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-medium truncate">
                        {msg.sender?.display_name || msg.sender?.username || "Unknown"}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-xs"
                        onClick={() => onJumpToMessage(msg.id)}
                      >
                        Jump
                      </Button>
                    </div>
                    {msg.content ? (
                      <MessageMarkdown
                        content={msg.content}
                        isOwn={false}
                        myUsername={myUsername} mentionRoles={mentionRoles} mentionChannels={mentionChannels} myRoleIds={myRoleIds} onChannelClick={onChannelClick}
                        className="text-sm whitespace-pre-wrap break-words text-muted-foreground"
                      />
                    ) : (
                      <span className="text-muted-foreground italic">[Media]</span>
                    )}
                  </div>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        );
      })()}

      {pinnedMessages.length > 0 && (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon" title={`Pinned (${pinnedMessages.length})`}>
              <Pin className="h-4 w-4" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 p-0">
            <div className="px-3 py-2 border-b flex items-center gap-2 text-sm font-semibold">
              <Pin className="h-4 w-4" /> Pinned messages ({pinnedMessages.length})
            </div>
            <div className="p-2 space-y-2 max-h-[60vh] overflow-y-auto">
              {pinnedMessages.map((msg) => (
                <div
                  key={msg.id}
                  className="text-sm bg-muted/50 rounded px-3 py-2 hover:bg-muted transition-colors"
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-medium text-foreground truncate">
                      {msg.sender?.display_name || msg.sender?.username || "You"}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-xs"
                      onClick={() => onJumpToMessage(msg.id)}
                    >
                      Jump
                    </Button>
                  </div>
                  {msg.content ? (
                    <MessageMarkdown
                      content={msg.content}
                      isOwn={false}
                      myUsername={myUsername} mentionRoles={mentionRoles} mentionChannels={mentionChannels} myRoleIds={myRoleIds} onChannelClick={onChannelClick}
                      className="text-sm whitespace-pre-wrap break-words text-muted-foreground"
                    />

                  ) : (
                    <span className="text-muted-foreground italic">[Media]</span>
                  )}
                </div>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
