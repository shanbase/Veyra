import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { supabase } from "@/integrations/supabase/client";

const DEVICE_KEY = "veyra-push-device-id";

function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

let boundUserId: string | null = null;
let listenersRegistered = false;

async function saveToken(userId: string, token: string) {
  const platform = Capacitor.getPlatform();
  const { data: existing } = await supabase
    .from("native_push_tokens")
    .select("id")
    .eq("user_id", userId)
    .eq("token", token)
    .maybeSingle();
  if (existing?.id) {
    await supabase
      .from("native_push_tokens")
      .update({ enabled: true, last_seen_at: new Date().toISOString(), device_id: deviceId() })
      .eq("id", existing.id);
  } else {
    await supabase.from("native_push_tokens").insert({
      user_id: userId,
      token,
      platform,
      device_id: deviceId(),
      enabled: true,
    });
  }
}

export async function registerNativePush(userId: string): Promise<void> {
  if (!Capacitor.isNativePlatform() || !userId) return;

  boundUserId = userId;

  if (listenersRegistered) {
    try { await PushNotifications.register(); } catch { void 0; }
    return;
  }
  listenersRegistered = true;

  try {
    let perm = await PushNotifications.checkPermissions();
    if (perm.receive !== "granted") {
      perm = await PushNotifications.requestPermissions();
    }
    if (perm.receive !== "granted") return;

    await PushNotifications.addListener("registration", ({ value }) => {
      const target = boundUserId;
      if (!target) return;
      void saveToken(target, value).catch((error) =>
        console.warn("Failed to store push token:", error),
      );
    });
    await PushNotifications.addListener("registrationError", (error) => {
      console.warn("Push registration failed:", error);
    });
    await PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
      const data = (action.notification?.data || {}) as Record<string, string | undefined>;
      const type = data.type || "";
      let url = "/chat";
      if (type === "incoming_call" && data.conversation_id) {
        window.dispatchEvent(
          new CustomEvent("veyra:incoming-call-push", {
            detail: {
              conversationId: data.conversation_id,
              video: data.video === "true",
              callerName: data.caller_name || "",
            },
          }),
        );
        url = `/chat?c=${data.conversation_id}`;
      } else if (type === "friend_request" || type === "friend_accepted") url = "/friends";
      else if (type === "message_request" || type === "message_request_accepted") url = data.conversation_id ? `/chat?c=${data.conversation_id}` : "/message-requests";
      else if (type === "announcement") url = data.server_id && data.channel_id ? `/s/${data.server_id}?ch=${data.channel_id}` : "/announcements";
      else if (data.server_id && data.channel_id) url = `/s/${data.server_id}?ch=${data.channel_id}`;
      else if (data.conversation_id) url = `/chat?c=${data.conversation_id}`;
      else if (data.channel === "global") url = "/global-chat";
      window.dispatchEvent(new CustomEvent("veyra:push-open", { detail: { url } }));
    });
    await PushNotifications.register();
  } catch (error) {
    console.warn("Push notifications unavailable:", error);
  }
}
