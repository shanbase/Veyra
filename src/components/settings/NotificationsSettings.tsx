import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { apiFetch } from "@/lib/api/nativeSession";
import { useAuth } from "@/hooks/useAuth";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { Switch } from "@/components/ui/switch";
import { Bell, Loader2 } from "lucide-react";
import { UnsavedChangesBar } from "@/components/UnsavedChangesBar";

type NotifMode = "every" | "mentions" | "digest" | "off";

interface NotifPrefsState {
  dm_mode: NotifMode;
  global_mode: NotifMode;
  announcement_mode: NotifMode;
  digest_cooldown_minutes: number;
  friend_request_notifications: boolean;
  message_request_notifications: boolean;
}

const DEFAULTS: NotifPrefsState = {
  dm_mode: "every",
  global_mode: "off",
  announcement_mode: "every",
  digest_cooldown_minutes: 15,
  friend_request_notifications: true,
  message_request_notifications: true,
};

const MODE_OPTIONS: Array<{ value: NotifMode; label: string }> = [
  { value: "every", label: "All messages" },
  { value: "mentions", label: "Mentions only" },
  { value: "digest", label: "Digest (batched)" },
  { value: "off", label: "Nothing" },
];

function normalizeMode(value: unknown): NotifMode {
  return value === "every" || value === "mentions" || value === "digest" || value === "off"
    ? value
    : "off";
}

export function NotificationsSettings() {
  const { user } = useAuth();
  const [prefs, setPrefs] = useState<NotifPrefsState>(DEFAULTS);
  const [saved, setSaved] = useState<NotifPrefsState>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      const { data } = await supabase
        .from("notification_preferences")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();
      if (cancelled) return;
      if (data) {
        const loaded: NotifPrefsState = {
          dm_mode: normalizeMode((data as any).dm_mode),
          global_mode: normalizeMode((data as any).global_mode),
          announcement_mode: normalizeMode((data as any).announcement_mode),
          digest_cooldown_minutes: Number((data as any).digest_cooldown_minutes || 15),
          friend_request_notifications: (data as any).friend_request_notifications !== false && (data as any).friend_request_notifications !== 0,
          message_request_notifications: (data as any).message_request_notifications !== false && (data as any).message_request_notifications !== 0,
        };
        setPrefs(loaded);
        setSaved(loaded);
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const dirty = useMemo(
    () => JSON.stringify(prefs) !== JSON.stringify(saved),
    [prefs, saved],
  );

  const setMode = (key: "dm_mode" | "global_mode" | "announcement_mode", value: NotifMode) => {
    setPrefs((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = async () => {
    if (!user || saving) return;
    setSaving(true);
    const payload = {
      user_id: user.id,
      dm_mode: prefs.dm_mode,
      global_mode: prefs.global_mode,
      announcement_mode: prefs.announcement_mode,
      digest_cooldown_minutes: Math.max(1, Math.min(1440, Math.round(prefs.digest_cooldown_minutes) || 15)),
      friend_request_notifications: prefs.friend_request_notifications,
      message_request_notifications: prefs.message_request_notifications,
    };
    const { error } = await supabase
      .from("notification_preferences")
      .upsert(payload as any, { onConflict: "user_id" });
    setSaving(false);
    if (error) {
      toast({ title: "Couldn't save notification settings", description: error.message, variant: "destructive" });
      return;
    }
    setSaved(prefs);
    toast({ title: "Notification settings saved" });
  };

  const handleTest = async () => {
    if (testing) return;
    setTesting(true);
    try {
      const response = await apiFetch("/api/notifications/test", { method: "POST" });
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!response.ok || body.ok === false) {
        toast({
          title: "Test failed",
          description: body.error || "Could not send a test notification.",
          variant: "destructive",
        });
      } else {
        toast({ title: "Test notification sent — check your topic!" });
      }
    } catch {
      toast({ title: "Test failed", description: "Network error while sending.", variant: "destructive" });
    } finally {
      setTesting(false);
    }
  };

  const modeSelect = (
    key: "dm_mode" | "global_mode" | "announcement_mode",
    label: string,
    hint: string,
  ) => (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-white/[0.02] p-4 row-hover">
      <div className="space-y-0.5">
        <Label>{label}</Label>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <Select value={prefs[key]} onValueChange={(v) => setMode(key, v as NotifMode)}>
        <SelectTrigger className="h-9 w-44 flex-shrink-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {MODE_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  const toggleRow = (
    id: string,
    label: string,
    hint: string,
    checked: boolean,
    onChange: (v: boolean) => void,
    disabled: boolean,
    busy: boolean,
  ) => (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-white/[0.02] p-4 row-hover">
      <div className="space-y-0.5">
        <Label htmlFor={id}>{label}</Label>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {busy ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : (
        <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} />
      )}
    </div>
  );

  if (loading) {
    return (
      <Card className="glass">
        <CardContent className="flex items-center justify-center py-10 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      <Card className="glass">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bell className="h-5 w-5 text-brand" />
            Notifications
          </CardTitle>
          <CardDescription>
            Choose what pings you on desktop and mobile. Mentions always come through unless a
            channel is set to Nothing. Do Not Disturb still silences everything except mentions.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {modeSelect("dm_mode", "Direct messages", "Messages in your DM and group chats.")}
          {modeSelect("global_mode", "Global chat", "Messages in the global chat room.")}
          {modeSelect("announcement_mode", "Announcements", "Admin announcement posts.")}

          <div className="border-t border-white/20 pt-4">
            {toggleRow(
              "notif-friend-requests",
              "Friend requests",
              "Notify me when someone sends or accepts a friend request.",
              prefs.friend_request_notifications,
              (v) => setPrefs((prev) => ({ ...prev, friend_request_notifications: v })),
              false,
              false,
            )}
            {toggleRow(
              "notif-message-requests",
              "Message requests",
              "Notify me when someone asks to message you, or accepts your request.",
              prefs.message_request_notifications,
              (v) => setPrefs((prev) => ({ ...prev, message_request_notifications: v })),
              false,
              false,
            )}
            <div className="flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-white/[0.02] p-4 row-hover mt-3">
              <div className="space-y-0.5">
                <Label htmlFor="digest-cooldown">Digest cooldown</Label>
                <p className="text-xs text-muted-foreground">
                  Minimum minutes between batched digest notifications.
                </p>
              </div>
              <Input
                id="digest-cooldown"
                type="number"
                min={1}
                max={1440}
                value={prefs.digest_cooldown_minutes}
                onChange={(e) =>
                  setPrefs((prev) => ({ ...prev, digest_cooldown_minutes: Number(e.target.value) }))
                }
                className="h-9 w-24 flex-shrink-0"
              />
            </div>
          </div>

          <div className="border-t border-white/20 pt-6">
            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
              <div>
                <p className="text-sm font-medium">Phone push (Firebase)</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Push goes to every device where you&apos;re signed in — the Android app receives
                  Firebase notifications; the desktop app shows system notifications while unfocused.
                  Open the Android app once and allow notifications to register the device.
                </p>
              </div>
              <div className="flex items-center gap-2 mt-4">
                <Button type="button" variant="secondary" size="sm" onClick={() => void handleTest()} disabled={testing}>
                  {testing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
                  Send test to my devices
                </Button>
              </div>
            </div>
            <p className="mt-4 text-xs text-muted-foreground">
              The desktop app also shows system notifications for new messages while its window is
              unfocused, following these same settings.
            </p>
          </div>
        </CardContent>
      </Card>
      <UnsavedChangesBar
        visible={dirty}
        saving={saving}
        onSave={() => void handleSave()}
        onReset={() => setPrefs(saved)}
      />
    </>
  );
}
