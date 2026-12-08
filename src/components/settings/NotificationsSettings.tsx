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
import { Bell, Loader2 } from "lucide-react";
import { UnsavedChangesBar } from "@/components/UnsavedChangesBar";

type NotifMode = "every" | "mentions" | "digest" | "off";

interface NotifPrefsState {
  dm_mode: NotifMode;
  global_mode: NotifMode;
  announcement_mode: NotifMode;
  digest_cooldown_minutes: number;
  ntfy_server: string;
  ntfy_topic: string;
}

const DEFAULTS: NotifPrefsState = {
  dm_mode: "every",
  global_mode: "off",
  announcement_mode: "every",
  digest_cooldown_minutes: 15,
  ntfy_server: "https://ntfy.sh",
  ntfy_topic: "",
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
          ntfy_server: (data as any).ntfy_server || DEFAULTS.ntfy_server,
          ntfy_topic: (data as any).ntfy_topic || "",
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
      ntfy_server: prefs.ntfy_server.trim() || DEFAULTS.ntfy_server,
      ntfy_topic: prefs.ntfy_topic.trim() || null,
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
    <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-4">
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

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-10 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bell className="h-5 w-5" />
            Notifications
          </CardTitle>
          <CardDescription>
            Choose what pings you on desktop and mobile. Mentions always come through unless a
            channel is set to Nothing. Do Not Disturb still silences everything except mentions.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {modeSelect("dm_mode", "Direct messages", "Messages in your DM and group chats.")}
          {modeSelect("global_mode", "Global chat", "Messages in the global chat room.")}
          {modeSelect("announcement_mode", "Announcements", "Admin announcement posts.")}

          <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-4">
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

          <div className="space-y-3 rounded-lg border border-border p-4">
            <div>
              <p className="text-sm font-medium">Phone push (ntfy)</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Subscribe to your topic in the ntfy app (or any ntfy client) to get push
                notifications on your phone. Leave the topic empty to disable phone push.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ntfy-server">ntfy server</Label>
                <Input
                  id="ntfy-server"
                  value={prefs.ntfy_server}
                  onChange={(e) => setPrefs((prev) => ({ ...prev, ntfy_server: e.target.value }))}
                  placeholder="https://ntfy.sh"
                  className="font-mono text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ntfy-topic">Topic</Label>
                <Input
                  id="ntfy-topic"
                  value={prefs.ntfy_topic}
                  onChange={(e) => setPrefs((prev) => ({ ...prev, ntfy_topic: e.target.value }))}
                  placeholder="veyra-yourname-xxxx"
                  className="font-mono text-sm"
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => void handleTest()} disabled={testing}>
                {testing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
                Send test notification
              </Button>
              <span className="text-xs text-muted-foreground">
                Save first, then send yourself a test.
              </span>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            The desktop app also shows system notifications for new messages while its window is
            unfocused, following these same settings.
          </p>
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
