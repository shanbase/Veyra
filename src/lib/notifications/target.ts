export interface NotificationTargetSource {
  type: string;
  conversation_id?: string | null;
  server_id?: string | null;
  channel_id?: string | null;
  actor_id?: string | null;
}

// Where tapping a notification should land. Returns null for
// friend_accepted, which needs a DM lookup by actor before navigating.
export function resolveNotificationTarget(n: NotificationTargetSource): string | null {
  switch (n.type) {
    case "friend_request":
      return "/friends";
    case "friend_accepted":
      return null;
    case "message_request":
    case "message_request_accepted":
      return n.conversation_id ? `/chat?c=${n.conversation_id}` : "/message-requests";
    case "announcement":
      return n.server_id && n.channel_id
        ? `/s/${n.server_id}?ch=${n.channel_id}`
        : n.conversation_id
          ? `/chat?c=${n.conversation_id}`
          : "/announcements";
    case "mention":
    case "message":
    default:
      if (n.server_id && n.channel_id) return `/s/${n.server_id}?ch=${n.channel_id}`;
      if (n.conversation_id) return `/chat?c=${n.conversation_id}`;
      return "/global-chat";
  }
}

export function targetFromPushData(data: Record<string, string | undefined>): string {
  const type = data.type || "message";
  if (type === "friend_request" || type === "friend_accepted") return "/friends";
  if (type === "message_request" || type === "message_request_accepted") {
    return data.conversation_id ? `/chat?c=${data.conversation_id}` : "/message-requests";
  }
  if (type === "announcement") {
    if (data.server_id && data.channel_id) return `/s/${data.server_id}?ch=${data.channel_id}`;
    if (data.conversation_id) return `/chat?c=${data.conversation_id}`;
    return "/announcements";
  }
  if (data.server_id && data.channel_id) return `/s/${data.server_id}?ch=${data.channel_id}`;
  if (data.conversation_id) return `/chat?c=${data.conversation_id}`;
  return data.channel === "global" ? "/global-chat" : "/chat";
}
