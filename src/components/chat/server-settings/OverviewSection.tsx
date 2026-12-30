import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { Loader2, ImagePlus, Trash2, CalendarDays, Tag } from "lucide-react";
import {
  updateServer, bannerGradientCss, type ServerDetail, type ServerChannel,
} from "@/lib/chat/servers";
import { useAuth } from "@/hooks/useAuth";
import { uploadChatMedia } from "@/lib/media/uploadChatMedia";
import { compressImageForUpload } from "@/lib/media/imageCompress";
import { useSignedChatUrl } from "@/hooks/useSignedChatUrl";
import { signChatUrl } from "@/lib/media/mediaUrl";
import AvatarCropDialog from "@/components/settings/AvatarCropDialog";
import { ServerTagPill } from "@/components/chat/ServerTagPill";
import { ServerVerifiedBadge } from "@/components/chat/ServerVerifiedBadge";
import { UnsavedChangesBar } from "@/components/UnsavedChangesBar";
import { ServerTagIcon, SERVER_TAG_ICON_KEYS, isKnownTagIcon } from "@/components/chat/ServerTagIcon";
import { cn } from "@/lib/utils";

const BANNER_COLORS = [
  "#E8E3D8",
  "#FF2E93",
  "#FF3B30",
  "#FF7A1A",
  "#FFD60A",
  "#A55EEA",
  "#00B0F0",
  "#2EE6C8",
  "#7AC70C",
  "#3A3A3A",
];

const TAG_COLORS = [
  "#FF5C8A",
  "#FF9F43",
  "#FFD60A",
  "#7AC70C",
  "#2EE6C8",
  "#00B0F0",
  "#A55EEA",
  "#FF3B30",
];

function SignedFillImage({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const signed = useSignedChatUrl(src);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { setLoaded(false); }, [signed]);

  if (!signed) {
    return <span aria-hidden="true" className="absolute inset-0 animate-pulse bg-muted/40" />;
  }

  return (
    <>
      {!loaded && <span aria-hidden="true" className="absolute inset-0 animate-pulse bg-muted/40" />}
      <img
        src={signed}
        alt={alt}
        onLoad={() => setLoaded(true)}
        className={cn(className, loaded ? "opacity-100" : "invisible opacity-0")}
      />
    </>
  );
}

interface OverviewSectionProps {
  detail: ServerDetail;
  onChanged: () => void;
  canManage?: boolean;
  channels?: ServerChannel[];
}

export function OverviewSection({ detail, onChanged, canManage, channels = [] }: OverviewSectionProps) {
  const { user } = useAuth();
  const server = detail.server;
  const canEdit = !!canManage;
  const [name, setName] = useState(server.name);
  const [iconUrl, setIconUrl] = useState<string | null>(server.icon_url);
  const [iconPreview, setIconPreview] = useState<string | null>(server.icon_url);
  const [bannerUrl, setBannerUrl] = useState<string | null>(server.banner_url);
  const [bannerPreview, setBannerPreview] = useState<string | null>(server.banner_url);
  const [bannerGradient, setBannerGradient] = useState<string | null>(server.banner_gradient ?? null);
  const [description, setDescription] = useState(server.description ?? "");
  const [traits, setTraits] = useState<string[]>(() => {
    const initial = server.traits ?? [];
    return [...initial, "", "", "", "", ""].slice(0, 5);
  });
  const [tagName, setTagName] = useState(server.tag_name ?? "");
  const [tagBadge, setTagBadge] = useState<string | null>(server.tag_badge ?? null);
  const [tagColor, setTagColor] = useState<string | null>(server.tag_color ?? null);
  const [isPublic, setIsPublic] = useState(!!server.is_public);
  const [verificationLevel, setVerificationLevel] = useState(String(server.verification_level ?? 0));
  const [defaultNotifications, setDefaultNotifications] = useState(String(server.default_message_notifications ?? 0));
  const [explicitFilter, setExplicitFilter] = useState(String(server.explicit_content_filter ?? 0));
  const [ageRestricted, setAgeRestricted] = useState(!!server.age_restricted);
  const [systemChannelId, setSystemChannelId] = useState(server.system_channel_id || "");
  const [rulesChannelId, setRulesChannelId] = useState(server.rules_channel_id || "");
  const [saving, setSaving] = useState(false);
  const [cropBannerFile, setCropBannerFile] = useState<File | null>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  const cleanTraits = traits.map((t) => t.trim()).filter(Boolean);
  const dirty =
    name.trim() !== server.name ||
    iconUrl !== server.icon_url ||
    bannerUrl !== server.banner_url ||
    bannerGradient !== (server.banner_gradient ?? null) ||
    description.trim() !== (server.description ?? "") ||
    JSON.stringify(cleanTraits) !== JSON.stringify(server.traits ?? []) ||
    (tagName.toUpperCase() || "") !== (server.tag_name ?? "") ||
    tagBadge !== (server.tag_badge ?? null) ||
    tagColor !== (server.tag_color ?? null) ||
    isPublic !== !!server.is_public ||
    Number(verificationLevel) !== Number(server.verification_level ?? 0) ||
    Number(defaultNotifications) !== Number(server.default_message_notifications ?? 0) ||
    Number(explicitFilter) !== Number(server.explicit_content_filter ?? 0) ||
    ageRestricted !== !!server.age_restricted ||
    systemChannelId !== (server.system_channel_id || "") ||
    rulesChannelId !== (server.rules_channel_id || "");

  const uploadFor = async (file: File, folder: string) => {
    const compressed = await compressImageForUpload(file);
    const ext = compressed.name.split(".").pop() || "webp";
    const fileName = `${user?.id}/global/${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
    return uploadChatMedia("chat-images", fileName, compressed);
  };

  const handleIconPick = async (file: File | undefined) => {
    if (!file) return;
    setIconPreview(URL.createObjectURL(file));
    try {
      setIconUrl(await uploadFor(file, "server-icons"));
    } catch (error: any) {
      toast({ title: "Icon upload failed", description: error.message, variant: "destructive" });
      setIconPreview(server.icon_url);
    }
  };

  const handleBannerPick = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast({ title: "Server banner must be an image", variant: "destructive" });
      return;
    }
    // Open the cropper (drag to reposition, slider to zoom) like profile banners.
    setCropBannerFile(file);
  };

  const handleCroppedBanner = async (blob: Blob) => {
    setCropBannerFile(null);
    setBannerPreview(URL.createObjectURL(blob));
    try {
      const ext = blob.type.includes("gif") ? "gif" : "jpg";
      const file = new File([blob], `banner.${ext}`, { type: blob.type || "image/jpeg" });
      setBannerUrl(await uploadFor(file, "server-banners"));
      setBannerGradient(null);
    } catch (error: any) {
      toast({ title: "Banner upload failed", description: error.message, variant: "destructive" });
      setBannerPreview(server.banner_url);
    }
  };

  const handleRepositionBanner = async () => {
    if (!bannerUrl) return;
    try {
      const signed = await signChatUrl(bannerUrl).catch(() => "");
      const response = await fetch(signed || bannerUrl);
      if (!response.ok) throw new Error("Couldn't load the current banner.");
      const blob = await response.blob();
      const ext = blob.type.includes("gif") ? "gif" : "jpg";
      setCropBannerFile(new File([blob], `banner.${ext}`, { type: blob.type || "image/jpeg" }));
    } catch (error: any) {
      toast({ title: "Couldn't load banner", description: error.message, variant: "destructive" });
    }
  };

  const pickBannerColor = (hex: string | null) => {
    setBannerGradient(hex);
    if (hex) {
      setBannerUrl(null);
      setBannerPreview(null);
    }
  };

  const resetAll = () => {
    setName(server.name);
    setIconUrl(server.icon_url);
    setIconPreview(server.icon_url);
    setBannerUrl(server.banner_url);
    setBannerPreview(server.banner_url);
    setBannerGradient(server.banner_gradient ?? null);
    setDescription(server.description ?? "");
    setTraits([...(server.traits ?? []), "", "", "", "", ""].slice(0, 5));
    setTagName(server.tag_name ?? "");
    setTagBadge(server.tag_badge ?? null);
    setTagColor(server.tag_color ?? null);
    setIsPublic(!!server.is_public);
    setVerificationLevel(String(server.verification_level ?? 0));
    setDefaultNotifications(String(server.default_message_notifications ?? 0));
    setExplicitFilter(String(server.explicit_content_filter ?? 0));
    setAgeRestricted(!!server.age_restricted);
    setSystemChannelId(server.system_channel_id || "");
    setRulesChannelId(server.rules_channel_id || "");
  };

  const handleSave = async () => {
    const clean = name.trim();
    if (!clean || saving) return;
    setSaving(true);
    try {
      await updateServer(server.id, {
        name: clean,
        icon_url: iconUrl !== server.icon_url ? iconUrl : undefined,
        banner_url: bannerUrl !== server.banner_url ? bannerUrl : undefined,
        banner_gradient: bannerGradient,
        description: description.trim() || null,
        traits: cleanTraits.length ? cleanTraits : null,
        tag_name: tagName.trim() ? tagName.trim().toUpperCase() : null,
        tag_badge: tagBadge,
        tag_color: tagColor,
        is_public: isPublic !== !!server.is_public ? isPublic : undefined,
        verification_level: Number(verificationLevel) !== Number(server.verification_level ?? 0) ? Number(verificationLevel) : undefined,
        default_message_notifications: Number(defaultNotifications) !== Number(server.default_message_notifications ?? 0) ? Number(defaultNotifications) : undefined,
        explicit_content_filter: Number(explicitFilter) !== Number(server.explicit_content_filter ?? 0) ? Number(explicitFilter) : undefined,
        age_restricted: ageRestricted !== !!server.age_restricted ? ageRestricted : undefined,
        system_channel_id: systemChannelId !== (server.system_channel_id || "") ? (systemChannelId || null) : undefined,
        rules_channel_id: rulesChannelId !== (server.rules_channel_id || "") ? (rulesChannelId || null) : undefined,
      });
      toast({ title: "Server updated" });
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't update server", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const estLabel = server.created_at
    ? new Date(server.created_at).toLocaleDateString(undefined, { month: "short", year: "numeric" })
    : null;

  const bannerStyle = bannerPreview
    ? undefined
    : bannerGradient
      ? { background: bannerGradientCss(bannerGradient) }
      : undefined;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Server Profile</h2>
        <p className="text-sm text-muted-foreground mt-0.5">
          {canEdit
            ? "Customize how your server appears in invite links and to members."
            : "This server's public profile."}
        </p>
      </div>

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="space-y-6 min-w-0">
          <div className="relative h-36 rounded-xl overflow-hidden border border-border bg-sidebar-accent" style={bannerStyle}>
            {bannerPreview ? (
              <SignedFillImage src={bannerPreview} alt="Server banner" className="h-full w-full object-cover" />
            ) : !bannerGradient ? (
              <div className="h-full w-full bg-gradient-to-r from-primary/20 via-primary/10 to-transparent" />
            ) : null}
            {canEdit && (
              <div className="absolute bottom-3 right-3 flex gap-2">
                {bannerUrl && (
                  <button
                    type="button"
                    onClick={() => void handleRepositionBanner()}
                    className="rounded-lg bg-black/60 px-3 py-1.5 text-xs font-medium text-white hover:bg-black/80 transition-colors"
                  >
                    Reposition
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => bannerInputRef.current?.click()}
                  className="rounded-lg bg-black/60 px-3 py-1.5 text-xs font-medium text-white hover:bg-black/80 transition-colors"
                >
                  {bannerUrl ? "Change Banner" : "Upload Banner"}
                </button>
              </div>
            )}
            <input
              ref={bannerInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void handleBannerPick(e.target.files?.[0])}
            />
          </div>

          {canEdit && (
            <div className="flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-white/[0.02] p-4 row-hover">
              <div className="space-y-0.5">
                <Label htmlFor="server-public" className="text-sm font-medium">
                  Public server
                </Label>
                <p className="text-xs text-muted-foreground">
                  Anyone signed in to Veyra can find this server on the Discover page and join without an invite link. Private channels stay restricted to members with access.
                </p>
              </div>
              <Switch
                id="server-public"
                checked={isPublic}
                onCheckedChange={setIsPublic}
                disabled={saving}
              />
            </div>
          )}

          <div className="border-t border-white/20 my-5" />

          {canEdit && (
            <div className="space-y-4 rounded-xl border border-white/10 bg-white/[0.02] p-4">
              <div>
                <h3 className="text-sm font-semibold">Safety &amp; Defaults</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Who can join, what new members are notified about, and where server messages land.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="server-verification">Verification level</Label>
                  <Select value={verificationLevel} onValueChange={setVerificationLevel}>
                    <SelectTrigger id="server-verification">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="0">None</SelectItem>
                      <SelectItem value="1">Low</SelectItem>
                      <SelectItem value="2">Medium (account at least 5 minutes old)</SelectItem>
                      <SelectItem value="3">High (account at least 10 minutes old)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="server-default-notifications">Default notifications</Label>
                  <Select value={defaultNotifications} onValueChange={setDefaultNotifications}>
                    <SelectTrigger id="server-default-notifications">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="0">All messages</SelectItem>
                      <SelectItem value="1">Only mentions</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="server-content-filter">Explicit media filter</Label>
                  <Select value={explicitFilter} onValueChange={setExplicitFilter}>
                    <SelectTrigger id="server-content-filter">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="0">Don&apos;t scan media</SelectItem>
                      <SelectItem value="1">Scan media from members without roles</SelectItem>
                      <SelectItem value="2">Scan media from all members</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-white/[0.02] p-3 row-hover">
                  <div className="space-y-0.5">
                    <Label htmlFor="server-age-restricted" className="text-sm font-medium">Age-restricted server</Label>
                    <p className="text-xs text-muted-foreground">Marks this server as intended for adult audiences.</p>
                  </div>
                  <Switch id="server-age-restricted" checked={ageRestricted} onCheckedChange={setAgeRestricted} disabled={saving} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="server-system-channel">System channel</Label>
                  <Select value={systemChannelId || "__none"} onValueChange={(v) => setSystemChannelId(v === "__none" ? "" : v)}>
                    <SelectTrigger id="server-system-channel">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none">No system channel</SelectItem>
                      {channels.map((c) => (
                        <SelectItem key={c.id} value={c.id}>#{c.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="server-rules-channel">Rules channel</Label>
                  <Select value={rulesChannelId || "__none"} onValueChange={(v) => setRulesChannelId(v === "__none" ? "" : v)}>
                    <SelectTrigger id="server-rules-channel">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none">No rules channel</SelectItem>
                      {channels.map((c) => (
                        <SelectItem key={c.id} value={c.id}>#{c.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
          )}

          <div className="border-t border-white/20 my-5" />

          {canEdit && (
            <div className="space-y-1.5">
              <Label>Banner color</Label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => pickBannerColor(null)}
                  className={cn(
                    "h-10 w-14 rounded-lg border border-border bg-muted/40 text-xs text-muted-foreground transition-all hover:border-primary/50",
                    !bannerGradient && "ring-2 ring-primary ring-offset-2 ring-offset-background",
                  )}
                >
                  None
                </button>
                {BANNER_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Banner color ${hex}`}
                    onClick={() => pickBannerColor(hex)}
                    className={cn(
                      "h-10 w-14 rounded-lg transition-all hover:scale-[1.03]",
                      bannerGradient === hex && "ring-2 ring-primary ring-offset-2 ring-offset-background",
                    )}
                    style={{ background: bannerGradientCss(hex) }}
                  />
                ))}
              </div>
              {bannerUrl && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive -ml-2 px-1"
                  onClick={() => { setBannerUrl(null); setBannerPreview(null); }}
                >
                  <Trash2 className="h-4 w-4 mr-1" /> Remove banner image
                </Button>
              )}
            </div>
          )}

          <div className="flex items-end gap-4">
            <div className="space-y-1.5 flex-1">
              <Label htmlFor="server-name">Server Name</Label>
              <Input
                id="server-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={100}
                disabled={!canEdit}
              />
            </div>
            {canEdit && (
              <div className="space-y-1.5">
                <Label>Server Icon</Label>
                <div className="flex items-center gap-2">
                  <label className="relative h-14 w-14 rounded-2xl bg-sidebar-accent overflow-hidden border border-border flex items-center justify-center cursor-pointer hover:border-primary/50 transition-colors">
                    {iconPreview ? (
                      <SignedFillImage src={iconPreview} alt="Server icon" className="h-full w-full object-cover" />
                    ) : (
                      <ImagePlus className="h-5 w-5 text-muted-foreground" />
                    )}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => void handleIconPick(e.target.files?.[0])}
                    />
                  </label>
                  {iconUrl && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive h-14"
                      onClick={() => { setIconUrl(null); setIconPreview(null); }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="server-description">Description</Label>
            <Textarea
              id="server-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={50}
              rows={2}
              disabled={!canEdit}
              placeholder="Tell the world a bit about this server."
            />
            <p className="text-right text-xs text-muted-foreground">{description.length}/50</p>
          </div>

          <div className="space-y-1.5">
            <Label>Traits</Label>
            <p className="text-xs text-muted-foreground">
              Add up to 5 traits to show off your server&apos;s interests and personality.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              {traits.map((trait, idx) => (
                <Input
                  key={idx}
                  value={trait}
                  maxLength={32}
                  disabled={!canEdit}
                  placeholder={`Trait ${idx + 1}`}
                  className="h-9 w-40"
                  onChange={(e) =>
                    setTraits((prev) => prev.map((t, i) => (i === idx ? e.target.value : t)))
                  }
                />
              ))}
            </div>
          </div>

          <div className="border-t border-white/20 my-5" />

          <div className="space-y-4 rounded-xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 flex-shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                <Tag className="h-5 w-5" />
              </span>
              <div>
                <h3 className="font-semibold">Server Tag</h3>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  A tag members can display next to their name — in chat, member lists, and on their
                  profile. Members choose which server&apos;s tag to show from their settings.
                </p>
              </div>
            </div>
            <div className="grid items-end gap-3 sm:grid-cols-[auto_1fr]">
              <div className="space-y-1.5">
                <Label htmlFor="server-tag-name">Name (up to 4 characters)</Label>
                <Input
                  id="server-tag-name"
                  value={tagName}
                  disabled={!canEdit}
                  maxLength={4}
                  placeholder="WUMP"
                  className="h-10 w-32 uppercase tracking-widest"
                  onChange={(e) =>
                    setTagName(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label>Preview — exactly as members see it</Label>
                <div className="flex h-10 items-center gap-2 rounded-lg border border-dashed border-border bg-background/60 px-3">
                  <span className="text-sm text-muted-foreground">you</span>
                  {tagName ? (
                    <ServerTagPill badge={tagBadge} name={tagName.toUpperCase()} color={tagColor} />
                  ) : (
                    <span className="text-xs italic text-muted-foreground">Type a name to preview the pill…</span>
                  )}
                </div>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Badge</Label>
              <div className="flex flex-wrap gap-1.5">
                {SERVER_TAG_ICON_KEYS.map((iconKey) => (
                  <button
                    key={iconKey}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setTagBadge((prev) => (prev === iconKey ? null : iconKey))}
                    className={cn(
                      "flex h-10 w-10 items-center justify-center rounded-lg bg-muted/50 transition-all hover:bg-muted",
                      tagBadge === iconKey && "ring-2 ring-primary ring-offset-2 ring-offset-background",
                    )}
                    aria-label={`Badge ${iconKey}`}
                    title={iconKey}
                  >
                    <ServerTagIcon icon={iconKey} className="h-5 w-5" />
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Color</Label>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() => setTagColor(null)}
                  className={cn(
                    "flex h-9 w-10 items-center justify-center rounded-lg border border-border bg-muted/40 text-[11px] text-muted-foreground",
                    !tagColor && "ring-2 ring-primary ring-offset-2 ring-offset-background",
                  )}
                >
                  None
                </button>
                {TAG_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    disabled={!canEdit}
                    aria-label={`Tag color ${hex}`}
                    onClick={() => setTagColor(hex)}
                    className={cn(
                      "flex h-9 w-10 items-center justify-center rounded-lg text-base transition-all hover:scale-105",
                      tagColor === hex && "ring-2 ring-primary ring-offset-2 ring-offset-background",
                    )}
                    style={{ color: hex, backgroundColor: `color-mix(in srgb, ${hex} 18%, transparent)` }}
                  >
                    {tagBadge && isKnownTagIcon(tagBadge) ? (
                      <ServerTagIcon icon={tagBadge} className="h-4 w-4" />
                    ) : (
                      <ServerTagIcon icon="sparkle" className="h-4 w-4" />
                    )}
                  </button>
                ))}
                <label
                  title="Custom color"
                  aria-label="Custom tag color"
                  className={`relative flex h-9 w-10 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-dashed border-border bg-muted/40 text-[11px] text-muted-foreground transition-all hover:scale-105 ${
                    tagColor && !TAG_COLORS.includes(tagColor) ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : ""
                  }`}
                  style={
                    tagColor && !TAG_COLORS.includes(tagColor)
                      ? { color: tagColor, backgroundColor: `color-mix(in srgb, ${tagColor} 18%, transparent)` }
                      : undefined
                  }
                >
                  +
                  <input
                    type="color"
                    value={tagColor && /^#[0-9a-fA-F]{6}$/.test(tagColor) ? tagColor : "#5865F2"}
                    disabled={!canEdit}
                    onChange={(e) => setTagColor(e.target.value.toUpperCase())}
                    className="absolute inset-0 cursor-pointer opacity-0"
                    aria-label="Custom tag color"
                  />
                </label>
              </div>
            </div>
            {tagName && canEdit && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-destructive -ml-2 px-1"
                onClick={() => { setTagName(""); setTagBadge(null); setTagColor(null); }}
              >
                <Trash2 className="h-4 w-4 mr-1" /> Remove server tag
              </Button>
            )}
          </div>

          <div className="border-t border-white/20 my-5" />

          <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3 flex items-center gap-3 row-hover">
            <CalendarDays className="h-4 w-4 text-muted-foreground flex-shrink-0" />
            <div className="text-sm">
              <p className="text-muted-foreground">Server created</p>
              <p className="font-medium">
                {server.created_at ? new Date(server.created_at).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : "—"}
              </p>
            </div>
          </div>

          <UnsavedChangesBar
            visible={canEdit && dirty}
            saving={saving}
            onSave={() => void handleSave()}
            onReset={resetAll}
          />
        </div>

        <div className="hidden lg:block">
          <div className="sticky top-4 overflow-hidden rounded-xl border border-white/10 bg-white/[0.03] backdrop-blur-md shadow-sm">
            <div className="h-24 w-full bg-sidebar-accent" style={bannerStyle}>
              {bannerPreview && (
                <SignedFillImage src={bannerPreview} alt="" className="h-full w-full object-cover" />
              )}
            </div>
            <div className="px-4 pb-4">
              <div className="relative -mt-8 mb-2 h-16 w-16 overflow-hidden rounded-2xl border-4 border-card bg-sidebar-accent">
                {iconPreview ? (
                  <SignedFillImage src={iconPreview} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-lg font-bold text-muted-foreground">
                    {(name.trim() || server.name || "?")[0]?.toUpperCase()}
                  </div>
                )}
              </div>
              <p className="flex items-center gap-2 truncate font-semibold">
                {name.trim() || server.name}
                {server.is_verified && <ServerVerifiedBadge />}
                {tagName && <ServerTagPill badge={tagBadge} name={tagName.toUpperCase()} color={tagColor} />}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                <span className="mr-1 inline-block h-2 w-2 rounded-full bg-green-500 align-middle" />
                {detail.members.length} Members
                {estLabel && <span> · Est. {estLabel}</span>}
              </p>
              {description.trim() && (
                <p className="mt-2 text-sm text-foreground/90">{description.trim()}</p>
              )}
              {cleanTraits.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {cleanTraits.map((trait) => (
                    <span
                      key={trait}
                      className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium"
                    >
                      {trait}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {cropBannerFile && (
        <AvatarCropDialog
          open={!!cropBannerFile}
          file={cropBannerFile}
          onCancel={() => setCropBannerFile(null)}
          onCropped={(blob) => void handleCroppedBanner(blob)}
          aspect={3}
          shape="rect"
          title="Crop your banner"
          outputWidth={1500}
        />
      )}
    </div>
  );
}
