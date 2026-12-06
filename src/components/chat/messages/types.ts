// Shared chat-domain types. Extracted from ChatView so message helpers,
// list items, and tests don't depend on the container component.

export interface Reaction {
  id: string;
  emoji: string;
  user_id: string;
  message_id: string;
}

export interface Message {
  id: string;
  content: string;
  sender_id: string | null;
  created_at: string;
  read_at: string | null;
  delivered_at?: string | null;
  edited_at: string | null;
  image_url: string | null;
  reply_to_id: string | null;
  thread_conversation_id?: string | null;
  thread_reply_count?: number | null;
  is_pinned?: boolean;
  is_forwarded?: boolean;
  pinned_at?: string | null;
  pinned_by?: string | null;
  sender?: {
    username: string;
    display_name: string | null;
    avatar_url: string | null;
  };
  reactions?: Reaction[];
  replied_message?: {
    id: string;
    content: string;
    sender_id: string | null;
    sender?: {
      username: string;
      display_name: string | null;
    };
  };
  _status?: "sending" | "sent" | "delivered" | "read";
}

export interface Profile {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  custom_status_text?: string | null;
  custom_status_emoji?: string | null;
  custom_status_expires_at?: string | null;
}
