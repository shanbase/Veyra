import { useState, useRef, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { apiFetch, isNativeVeyraApp } from "@/lib/api/nativeSession";
import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { useAuth, syncAuthUserProfile } from "@/hooks/useAuth";
import { refreshAuthUser } from "@/lib/api/authApi";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { exceedsMaxUploadSize, MAX_UPLOAD_SIZE_BYTES, MAX_UPLOAD_SIZE_LABEL } from "@/lib/media/uploadLimits";
import { cn } from "@/lib/utils";
import { ArrowLeft, Camera, Eye, KeyRound, SlidersHorizontal, Sparkles, User, Palette, Shield, Settings2, Search, Bell } from "lucide-react";
import PrivacySettings from "@/components/settings/PrivacySettings";
import { AccountSettings } from "@/components/settings/AccountSettings";
import { ProfileDetailsEditor, type ProfileDetailsPreview } from "@/components/settings/ProfileDetailsEditor";
import { ProfileCardPreview, type ProfilePreviewData } from "@/components/profile/ProfileCardPreview";
import {
  parseLanguages,
  parseProfileLayout,
  parseProfileSong,
  parseStringArray,
} from "@/lib/chat/profileFields";
import { ServerTagPicker } from "@/components/settings/ServerTagPicker";
import { NotificationsSettings } from "@/components/settings/NotificationsSettings";
import { Input } from "@/components/ui/input";
import { FriendCodeCard } from "@/components/settings/FriendCodeCard";
import { AvatarCard } from "@/components/settings/AvatarCard";
import { BannerCard } from "@/components/settings/BannerCard";
import { UsernameCard } from "@/components/settings/UsernameCard";
import { AboutCard } from "@/components/settings/AboutCard";
import { GradientCard, type ProfileGradient } from "@/components/settings/GradientCard";
import { AppearanceCard } from "@/components/settings/AppearanceCard";
import { SessionCard } from "@/components/settings/SessionCard";
import { SettingsCardSkeleton } from "@/components/Skeletons";
import AvatarCropDialog from "@/components/settings/AvatarCropDialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useSignedChatUrl } from "@/hooks/useSignedChatUrl";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";


const PRONOUNS_MAX = 30;
const BIO_MAX = 500;

// Client-side rate limits (in ms). Note: enforced only locally — a determined
// user could bypass these, but they're enough to stop accidental spam.
const AVATAR_COOLDOWN_MS = 5 * 60 * 1000;
const USERNAME_COOLDOWN_MS = 5 * 60 * 1000;
const BANNER_COOLDOWN_MS = 5 * 60 * 1000;
const BANNER_ASPECT = 2; // 2:1 banner (1.5x taller than the previous 3:1)
const MAX_BANNER_VIDEO_MS = 5_000;

// Reads a video file's duration without uploading it; used to enforce the
// 5-second cap on animated banner media before the upload link is requested.
const probeVideoDurationMs = (file: File) =>
  new Promise<number>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(Math.round(video.duration * 1000));
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read the video file."));
    };
    video.src = url;
  });

const DEFAULT_GRADIENT: ProfileGradient = { enabled: false, from: "#5865F2", to: "#EB459E", angle: 0 };

const parseGradient = (raw: string | null | undefined): ProfileGradient => {
  if (!raw) return DEFAULT_GRADIENT;
  try {
    const g = JSON.parse(raw);
    if (typeof g?.from === "string" && typeof g?.to === "string") {
      return {
        enabled: !!g.enabled,
        from: g.from,
        to: g.to,
        angle: typeof g.angle === "number" ? g.angle : 0,
      };
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_GRADIENT;
};

const useCountdown = (target: number | null) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!target) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [target]);
  if (!target) return 0;
  return Math.max(0, target - now);
};

const formatRemaining = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}m ${r}s` : `${r}s`;
};

function GroupLabel({ icon: Icon, label }: { icon: typeof Camera; label: string }) {
  return (
    <div className="flex items-center gap-3 pt-2">
      <span className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
        <Icon className="h-4 w-4" />
      </span>
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
      <span className="h-px flex-1 bg-border/60" />
    </div>
  );
}

export default function Settings() {
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  const [username, setUsername] = useState("");
  const [currentUsername, setCurrentUsername] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  const [gradient, setGradient] = useState<ProfileGradient>(DEFAULT_GRADIENT);
  const [savedGradient, setSavedGradient] = useState<ProfileGradient>(DEFAULT_GRADIENT);
  const [savingGradient, setSavingGradient] = useState(false);
  const [bio, setBio] = useState("");
  const [currentBio, setCurrentBio] = useState("");
  const [pronouns, setPronouns] = useState("");
  const [currentPronouns, setCurrentPronouns] = useState("");
  const [showBioPreview, setShowBioPreview] = useState(false);
  const [savingAbout, setSavingAbout] = useState(false);
  const [profileLoading, setProfileLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [cropBannerFile, setCropBannerFile] = useState<File | null>(null);
  const [bannerVideo, setBannerVideo] = useState<{ file: File; durationMs: number } | null>(null);
  const [bannerMediaKind, setBannerMediaKind] = useState<"image" | "video">("image");
  const [shellVersion, setShellVersion] = useState<string | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeSection, setActiveSectionState] = useState(() => {
    const fromUrl = searchParams.get("section");
    // Legacy deep links: About folded into Profile; Username/Session into Account.
    const legacy: Record<string, string> = { about: "profile", username: "account", session: "account" };
    const section = fromUrl ? legacy[fromUrl] ?? fromUrl : null;
    const valid = ["profile", "account", "appearance", "notifications", "privacy"];
    return section && valid.includes(section) ? section : "profile";
  });
  const setActiveSection = (sectionId: string) => {
    setActiveSectionState(sectionId);
    setSearchParams(sectionId === "profile" ? {} : { section: sectionId }, { replace: true });
  };
  const [settingsQuery, setSettingsQuery] = useState("");
  const [searchActiveIdx, setSearchActiveIdx] = useState(0);
  const signedFooterAvatar = useSignedChatUrl(avatarUrl);
  // Live profile preview (sticky right rail): Settings-owned fields come
  // from this page's state; details-editor fields stream up via callback.
  const [detailsPreview, setDetailsPreview] = useState<ProfileDetailsPreview | null>(null);
  const [tagInfo, setTagInfo] = useState<ProfilePreviewData["tagInfo"]>(null);
  const [previewMeta, setPreviewMeta] = useState<{
    displayName: string | null;
    createdAt: string | null;
    badges: unknown;
    customStatus: ProfilePreviewData["customStatus"];
  }>({ displayName: null, createdAt: null, badges: null, customStatus: null });

  // Native shells only: show the installed binary version in the updates card.
  useEffect(() => {
    if (!isNativeVeyraApp()) return;
    void (async () => {
      try {
        if (window.veyraDesktop?.getVersion) {
          setShellVersion(await window.veyraDesktop.getVersion());
        } else if (Capacitor.isNativePlatform()) {
          const info = await App.getInfo();
          if (info?.version) setShellVersion(info.version);
        }
      } catch {
        // Version display is cosmetic — ignore failures.
      }
    })();
  }, []);

  const [avatarNextAt, setAvatarNextAt] = useState<number | null>(null);
  const [usernameNextAt, setUsernameNextAt] = useState<number | null>(null);
  const [bannerNextAt, setBannerNextAt] = useState<number | null>(null);
  const avatarRemaining = useCountdown(avatarNextAt);
  const usernameRemaining = useCountdown(usernameNextAt);
  const bannerRemaining = useCountdown(bannerNextAt);

  useEffect(() => {
    if (!user) return;
    const a = Number(localStorage.getItem(`rl:avatar:${user.id}`)) || 0;
    const u = Number(localStorage.getItem(`rl:username:${user.id}`)) || 0;
    const b = Number(localStorage.getItem(`rl:banner:${user.id}`)) || 0;
    if (a > Date.now()) setAvatarNextAt(a);
    if (u > Date.now()) setUsernameNextAt(u);
    if (b > Date.now()) setBannerNextAt(b);
  }, [user]);


  useEffect(() => {
    const fetchProfile = async () => {
      if (!user) return;
      setProfileLoading(true);
      const [{ data }, { data: linkRows }] = await Promise.all([
        supabase
          .from("profiles")
          .select("username, display_name, avatar_url, banner_url, banner_gradient, bio, pronouns, banner_media_kind, created_at, badges, custom_status_text, custom_status_emoji, custom_status_expires_at, status_mode, interests, languages_spoken, profile_song, profile_layout")
          .eq("id", user.id)
          .single(),
        supabase.from("profile_links").select("id, label, url").eq("user_id", user.id).order("position", { ascending: true }),
      ]);
      if (data) {
        setCurrentUsername(data.username);
        setUsername(data.username);
        setAvatarUrl(data.avatar_url);
        setBannerUrl((data as any).banner_url ?? null);
        const g = parseGradient((data as any).banner_gradient ?? null);
        setGradient(g);
        setSavedGradient(g);
        setCurrentBio((data as any).bio ?? "");
        setBio((data as any).bio ?? "");
        setCurrentPronouns((data as any).pronouns ?? "");
        setPronouns((data as any).pronouns ?? "");
        setBannerMediaKind((data as any).banner_media_kind === "video" ? "video" : "image");
        setPreviewMeta({
          displayName: (data as any).display_name ?? null,
          createdAt: (data as any).created_at ?? null,
          badges: (data as any).badges ?? null,
          customStatus: {
            custom_status_text: (data as any).custom_status_text ?? null,
            custom_status_emoji: (data as any).custom_status_emoji ?? null,
            custom_status_expires_at: (data as any).custom_status_expires_at ?? null,
          },
        });
        // Seed the preview with the saved details so sections other than
        // Profile (which mount the editor) still show a complete card.
        setDetailsPreview((prev) => prev ?? {
          statusMode: ((data as any).status_mode as ProfileDetailsPreview["statusMode"]) || "online",
          interests: parseStringArray((data as any).interests),
          languages: parseLanguages((data as any).languages_spoken),
          links: ((linkRows as { id: string; label: string; url: string }[]) || []).map(({ id, label, url }) => ({ id, label, url })),
          song: parseProfileSong((data as any).profile_song),
          layout: parseProfileLayout((data as any).profile_layout),
        });
      }
      setProfileLoading(false);
    };
    fetchProfile();
  }, [user]);


  const uploadProfileImage = async (
    bucket: "avatars" | "banners",
    data: Blob | File,
    contentType: string,
    column: "avatar_url" | "banner_url"
  ) => {
    if (!user) return null;
    if (exceedsMaxUploadSize(data)) {
      throw new Error(`Maximum file size is ${MAX_UPLOAD_SIZE_LABEL}.`);
    }
    let signedUpload: { mode?: string; path?: string; token?: string; uploadUrl?: string; publicUrl?: string; error?: string } | null = null;
    let signOk = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const signResponse = await apiFetch('/api/storage/profile-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bucket, contentType, size: data.size }),
      });
      signedUpload = await signResponse.json() as typeof signedUpload;
      signOk = signResponse.ok;
      if (signOk && signedUpload?.publicUrl) break;
      if (signResponse.status < 500 && signResponse.status !== 429) break;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
    if (!signOk || !signedUpload?.publicUrl || (signedUpload.mode !== 'bucket' && (!signedUpload.path || !signedUpload.token))) {
      throw new Error(signedUpload?.error || 'Could not prepare the profile image upload.');
    }

    if (signedUpload.mode === 'bucket') {
      if (!signedUpload.uploadUrl) throw new Error('Could not prepare the profile image upload.');
      const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const put = await fetch(signedUpload.uploadUrl, {
            method: 'PUT',
            body: data,
            headers: { 'Content-Type': contentType },
          });
          if (put.ok) { lastError = null; break; }
          const err = new Error(`Upload failed (${put.status}).`) as Error & { noRetry?: boolean };
          if (put.status < 500 && put.status !== 429) err.noRetry = true;
          throw err;
        } catch (error) {
          lastError = error;
          if ((error as { noRetry?: boolean })?.noRetry) break;
          if (error instanceof TypeError) {
            try {
              const proxy = await apiFetch('/api/storage/profile-upload-put', {
                method: 'POST',
                headers: {
                  'Content-Type': contentType,
                  'X-Upload-Bucket': bucket,
                },
                body: data,
              });
              if (proxy.ok) { lastError = null; break; }
              const errBody = await proxy.json().catch(() => ({})) as { error?: string };
              const err = new Error(errBody.error || `Upload failed (${proxy.status}).`) as Error & { noRetry?: boolean };
              if (proxy.status < 500 && proxy.status !== 429) err.noRetry = true;
              throw err;
            } catch (proxyError) {
              lastError = proxyError;
              if ((proxyError as { noRetry?: boolean })?.noRetry) break;
            }
          }
        }
        if (attempt < 2) await sleep(400 * (attempt + 1));
      }
      if (lastError) throw lastError;
    } else {
      const { error: uploadError } = await supabase.storage
        .from(bucket)
        .uploadToSignedUrl(signedUpload.path!, signedUpload.token!, data, { contentType, cacheControl: '3600' });
      if (uploadError) throw uploadError;
    }

    const newUrl = signedUpload.publicUrl + `?t=${Date.now()}`;

    const { error: updateError } = await supabase
      .from("profiles")
      .update({ [column]: newUrl } as any)
      .eq("id", user.id);
    if (updateError) throw updateError;

    return newUrl;
  };

  const handleAvatarSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (!file || !user) return;

    if (avatarRemaining > 0) {
      toast({
        title: "Please wait",
        description: `You can change your profile picture again in ${formatRemaining(avatarRemaining)}.`,
        variant: "destructive",
      });
      return;
    }

    if (!file.type.startsWith("image/")) {
      toast({ title: "Please select an image file", variant: "destructive" });
      return;
    }

    if (file.size > MAX_UPLOAD_SIZE_BYTES) {
      toast({ title: `Image must be ${MAX_UPLOAD_SIZE_LABEL} or smaller`, variant: "destructive" });
      return;
    }

    setCropFile(file);
  };

  const handleCroppedUpload = async (blob: Blob) => {
    if (!user) return;
    setCropFile(null);
    setUploadingAvatar(true);
    try {
      const isGif = blob.type === "image/gif";
      const newUrl = await uploadProfileImage(
        "avatars",
        blob,
        isGif ? "image/gif" : "image/jpeg",
        "avatar_url"
      );
      if (newUrl) {
        setAvatarUrl(newUrl);
        syncAuthUserProfile({ avatar_url: newUrl });
        void refreshAuthUser();
        const next = Date.now() + AVATAR_COOLDOWN_MS;
        localStorage.setItem(`rl:avatar:${user.id}`, String(next));
        setAvatarNextAt(next);
        toast({ title: "Profile picture updated!" });
      }
    } catch (error: any) {
      toast({ title: "Error uploading avatar", description: error.message, variant: "destructive" });
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleBannerSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (bannerInputRef.current) bannerInputRef.current.value = "";
    if (!file || !user) return;

    if (bannerRemaining > 0) {
      toast({
        title: "Please wait",
        description: `You can change your banner again in ${formatRemaining(bannerRemaining)}.`,
        variant: "destructive",
      });
      return;
    }

    const isVideo = file.type.startsWith("video/");
    if (!file.type.startsWith("image/") && !isVideo) {
      toast({ title: "Please select an image or video file", variant: "destructive" });
      return;
    }

    if (file.size > MAX_UPLOAD_SIZE_BYTES) {
      toast({ title: `File must be ${MAX_UPLOAD_SIZE_LABEL} or smaller`, variant: "destructive" });
      return;
    }

    if (isVideo) {
      // Banner videos skip the crop dialog (they are already composed) but
      // must obey the 5-second animated-media cap enforced server-side too.
      try {
        const durationMs = await probeVideoDurationMs(file);
        if (durationMs > MAX_BANNER_VIDEO_MS) {
          toast({ title: "Banner videos must be 5 seconds or shorter", variant: "destructive" });
          return;
        }
        setBannerVideo({ file, durationMs });
      } catch {
        toast({ title: "Could not read that video file", variant: "destructive" });
      }
      return;
    }

    setCropBannerFile(file);
  };

  const handleBannerVideoUpload = async () => {
    if (!user || !bannerVideo) return;
    setBannerVideo(null);
    setUploadingBanner(true);
    try {
      const contentType = bannerVideo.file.type === "video/webm" ? "video/webm" : "video/mp4";
      const newUrl = await uploadProfileImage("banners", bannerVideo.file, contentType, "banner_url");
      if (newUrl) {
        await supabase
          .from("profiles")
          .update({ banner_media_kind: "video", banner_media_duration_ms: bannerVideo.durationMs } as any)
          .eq("id", user.id);
        setBannerUrl(newUrl);
        setBannerMediaKind("video");
        const next = Date.now() + BANNER_COOLDOWN_MS;
        localStorage.setItem(`rl:banner:${user.id}`, String(next));
        setBannerNextAt(next);
        toast({ title: "Banner updated!" });
      }
    } catch (error: any) {
      toast({ title: "Error uploading banner", description: error.message, variant: "destructive" });
    } finally {
      setUploadingBanner(false);
    }
  };

  const handleCroppedBannerUpload = async (blob: Blob) => {
    if (!user) return;
    setCropBannerFile(null);
    setUploadingBanner(true);
    try {
      const isGif = blob.type === "image/gif";
      const newUrl = await uploadProfileImage(
        "banners",
        blob,
        isGif ? "image/gif" : "image/jpeg",
        "banner_url"
      );
      if (newUrl) {
        await supabase
          .from("profiles")
          .update({ banner_media_kind: "image", banner_media_duration_ms: null } as any)
          .eq("id", user.id);
        setBannerUrl(newUrl);
        setBannerMediaKind("image");
        const next = Date.now() + BANNER_COOLDOWN_MS;
        localStorage.setItem(`rl:banner:${user.id}`, String(next));
        setBannerNextAt(next);
        toast({ title: "Banner updated!" });
      }
    } catch (error: any) {
      toast({ title: "Error uploading banner", description: error.message, variant: "destructive" });
    } finally {
      setUploadingBanner(false);
    }
  };


  const handleUsernameChange = async () => {
    if (!user || !username.trim() || username === currentUsername) return;

    if (usernameRemaining > 0) {
      toast({
        title: "Please wait",
        description: `You can change your username again in ${formatRemaining(usernameRemaining)}.`,
        variant: "destructive",
      });
      return;
    }

    setLoading(true);

    try {
      const { data: existingUser } = await supabase
        .from("profiles")
        .select("id")
        .eq("username", username.trim())
        .neq("id", user.id)
        .maybeSingle();

      if (existingUser) {
        toast({ title: "Username already taken", variant: "destructive" });
        setLoading(false);
        return;
      }

      const { error } = await supabase
        .from("profiles")
        .update({ username: username.trim(), display_name: username.trim() })
        .eq("id", user.id);

      if (error) throw error;

      setCurrentUsername(username.trim());
      setPreviewMeta((prev) => ({ ...prev, displayName: username.trim() }));
      syncAuthUserProfile({ username: username.trim(), display_name: username.trim() });
      void refreshAuthUser();
      const next = Date.now() + USERNAME_COOLDOWN_MS;
      localStorage.setItem(`rl:username:${user.id}`, String(next));
      setUsernameNextAt(next);
      toast({ title: "Username updated!" });
    } catch (error: any) {
      toast({ title: "Error updating username", description: error.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const handleAboutSave = async () => {
    if (!user) return;
    const trimmedBio = bio.slice(0, BIO_MAX);
    const trimmedPronouns = pronouns.trim().slice(0, PRONOUNS_MAX);
    setSavingAbout(true);
    try {
      const { error } = await supabase
        .from("profiles")
        .update({ bio: trimmedBio || null, pronouns: trimmedPronouns || null } as any)
        .eq("id", user.id);
      if (error) throw error;
      setCurrentBio(trimmedBio);
      setCurrentPronouns(trimmedPronouns);
      toast({ title: "Profile updated!" });
    } catch (error: any) {
      toast({ title: "Error updating profile", description: error.message, variant: "destructive" });
    } finally {
      setSavingAbout(false);
    }
  };

  const handleGradientSave = async () => {
    if (!user) return;
    setSavingGradient(true);
    const { error } = await supabase
      .from("profiles")
      .update({ banner_gradient: JSON.stringify(gradient) } as any)
      .eq("id", user.id);
    setSavingGradient(false);
    if (error) {
      toast({
        title: "Couldn't save gradient",
        description: error.message,
        variant: "destructive",
      });
    } else {
      setSavedGradient(gradient);
      toast({ title: "Gradient saved" });
    }
  };

  const handleSignOut = async () => {
    await signOut();
    navigate("/auth");
  };

  const handleCheckUpdates = () => {
    setCheckingUpdates(true);
    try {
      if (window.veyraDesktop?.checkForUpdates) {
        void window.veyraDesktop.checkForUpdates();
      } else {
        window.dispatchEvent(new Event("veyra:check-app-updates"));
      }
    } finally {
      // The native side takes over from here (update window
      // on desktop, dialog on Android) — nothing to await.
      setTimeout(() => setCheckingUpdates(false), 1500);
    }
  };

  const profileSkeleton = (
    <div className="space-y-6">
      <SettingsCardSkeleton />
      <SettingsCardSkeleton />
      <SettingsCardSkeleton />
    </div>
  );

  const SETTINGS_SEARCH_INDEX = [
    { section: "profile", anchor: "settings-avatar", label: "Avatar", keywords: "avatar picture pfp photo image" },
    { section: "profile", anchor: "settings-details", label: "Profile details, music & layout", keywords: "music song audio profile song interests languages layout details" },
    { section: "profile", anchor: "settings-banner", label: "Profile banner", keywords: "banner image video gif crop cover" },
    { section: "profile", anchor: "settings-server-tag", label: "Server tags", keywords: "server tag tags badge altr display name pill" },
    { section: "profile", anchor: "settings-friend-code", label: "Friend code", keywords: "friend code add friend qr link" },
    { section: "profile", anchor: "settings-gradient", label: "Profile gradient", keywords: "gradient color colors profile card" },
    { section: "account", anchor: "settings-username", label: "Username", keywords: "username name change handle" },
    { section: "account", anchor: "settings-email", label: "Email address", keywords: "email change email address account login" },
    { section: "profile", anchor: "settings-about", label: "Bio & pronouns", keywords: "bio about pronouns about me description" },
    { section: "appearance", anchor: "settings-appearance", label: "Appearance", keywords: "theme appearance dark light color font mode" },
    { section: "notifications", anchor: "settings-notifications", label: "Notifications", keywords: "notifications push alerts digest mentions desktop mobile ping firebase" },
    { section: "account", anchor: "settings-password", label: "Password", keywords: "password change security login credential" },
    { section: "privacy", anchor: "settings-requests", label: "Friend & message requests", keywords: "friend requests message requests privacy allow who can contact" },
    { section: "privacy", anchor: "settings-blocked", label: "Blocked & ignored users", keywords: "block ignored unblock unignore banned mute people" },
    { section: "account", anchor: "settings-sessions", label: "Active sessions & sign out", keywords: "session sign out logout devices updates app version reactivate disable delete account" },
  ];

  const settingsSearchResults = (() => {
    const q = settingsQuery.trim().toLowerCase();
    if (!q) return [];
    return SETTINGS_SEARCH_INDEX.filter(
      (entry) =>
        entry.label.toLowerCase().includes(q) || entry.keywords.toLowerCase().includes(q),
    ).slice(0, 8);
  })();

  const goToSetting = (section: string, anchor: string) => {
    setActiveSection(section);
    setSettingsQuery("");
    window.setTimeout(() => {
      document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
  };

  const PROFILE_JUMPS = [
    { anchor: "settings-avatar", label: "Avatar" },
    { anchor: "settings-details", label: "Details & music" },
    { anchor: "settings-banner", label: "Banner" },
    { anchor: "settings-about", label: "About" },
    { anchor: "settings-server-tag", label: "Server tags" },
    { anchor: "settings-friend-code", label: "Friend code" },
    { anchor: "settings-gradient", label: "Gradient" },
  ];

  const SECTIONS = [
    {
      id: "profile",
      label: "Profile",
      icon: User,
      content: profileLoading ? (
        profileSkeleton
      ) : (
        <div className="space-y-6">
          <div className="sticky top-0 z-10 -mx-1 flex flex-wrap gap-1.5 bg-background/85 px-1 py-2 backdrop-blur-sm">
            {PROFILE_JUMPS.map((jump) => (
              <button
                key={jump.anchor}
                type="button"
                onClick={() => goToSetting("profile", jump.anchor)}
                className="rounded-full bg-muted/70 px-3 py-1 text-xs font-medium transition-colors hover:bg-muted"
              >
                {jump.label}
              </button>
            ))}
          </div>

          <GroupLabel icon={Camera} label="Media" />
          <div className="grid items-stretch gap-6 lg:grid-cols-2">
            <div id="settings-avatar" className="scroll-mt-4 min-w-0">
              <AvatarCard
                avatarUrl={avatarUrl}
                username={currentUsername}
                uploading={uploadingAvatar}
                cooldownLabel={avatarRemaining > 0 ? formatRemaining(avatarRemaining) : null}
                cooldownHint="Can be changed once every 5 minutes"
                inputRef={fileInputRef}
                onFileChange={handleAvatarSelect}
                onPick={() => fileInputRef.current?.click()}
              />
            </div>

            <div id="settings-banner" className="scroll-mt-4 min-w-0">
              <BannerCard
                bannerUrl={bannerUrl}
                mediaKind={bannerMediaKind}
                uploading={uploadingBanner}
                cooldownLabel={bannerRemaining > 0 ? formatRemaining(bannerRemaining) : null}
                cooldownHint="Can be changed once every 5 minutes"
                inputRef={bannerInputRef}
                onFileChange={handleBannerSelect}
                onPick={() => bannerInputRef.current?.click()}
              />
            </div>
          </div>

          <GroupLabel icon={SlidersHorizontal} label="Profile details" />
          <div id="settings-details" className="scroll-mt-4">
            <ProfileDetailsEditor onPreviewChange={setDetailsPreview} />
          </div>

          <div id="settings-about" className="scroll-mt-4">
            <AboutCard
              bio={bio}
              pronouns={pronouns}
              currentBio={currentBio}
              currentPronouns={currentPronouns}
              saving={savingAbout}
              showPreview={showBioPreview}
              onBioChange={setBio}
              onPronounsChange={setPronouns}
              onTogglePreview={() => setShowBioPreview((v) => !v)}
              onSave={handleAboutSave}
            />
          </div>

          <GroupLabel icon={Sparkles} label="Extras" />
          <div className="grid items-stretch gap-6 lg:grid-cols-2">
            <div id="settings-gradient" className="scroll-mt-4 min-w-0">
              <GradientCard
                gradient={gradient}
                savedGradient={savedGradient}
                saving={savingGradient}
                onChange={setGradient}
                onSave={handleGradientSave}
                onReset={() => setGradient(savedGradient)}
              />
            </div>

            <div id="settings-server-tag" className="scroll-mt-4 min-w-0">
              <ServerTagPicker onTagChange={setTagInfo} />
            </div>

            <div id="settings-friend-code" className="scroll-mt-4 min-w-0 lg:col-span-2">
              <FriendCodeCard />
            </div>
          </div>
        </div>
      ),
    },
    {
      id: "account",
      label: "Account",
      icon: KeyRound,
      content: (
        <div className="space-y-6">
          <div id="settings-username" className="scroll-mt-4">
            <UsernameCard
              username={username}
              currentUsername={currentUsername}
              saving={loading}
              cooldownLabel={usernameRemaining > 0 ? formatRemaining(usernameRemaining) : null}
              cooldownHint="Can be changed once every 5 minutes."
              onUsernameChange={setUsername}
              onSave={handleUsernameChange}
            />
          </div>
          <AccountSettings />
          <div id="settings-session" className="scroll-mt-4 space-y-6">
            <SessionCard
              showUpdates={isNativeVeyraApp()}
              shellVersion={shellVersion}
              checkingUpdates={checkingUpdates}
              onCheckUpdates={handleCheckUpdates}
              onSignOut={handleSignOut}
            />
          </div>
        </div>
      ),
    },
    {
      id: "appearance",
      label: "Appearance",
      icon: Palette,
      content: (
        <div className="space-y-6">
          <div id="settings-appearance" className="scroll-mt-4">
            <AppearanceCard />
          </div>
        </div>
      ),
    },
    {
      id: "notifications",
      label: "Notifications",
      icon: Bell,
      content: (
        <div className="space-y-6">
          <div id="settings-notifications" className="scroll-mt-4">
            <NotificationsSettings />
          </div>
        </div>
      ),
    },
    {
      id: "privacy",
      label: "Privacy & Security",
      icon: Shield,
      content: (
        <div className="space-y-6">
          <PrivacySettings />
        </div>
      ),
    },
  ];

  const showPreviewRail = ["profile", "account"].includes(activeSection);
  const previewData: ProfilePreviewData = {
    username: username || currentUsername,
    displayName: username || previewMeta.displayName,
    avatarUrl,
    bannerUrl,
    bannerMediaKind,
    gradient,
    bio: bio || null,
    pronouns: pronouns || null,
    statusMode: detailsPreview?.statusMode ?? null,
    customStatus: previewMeta.customStatus,
    badges: previewMeta.badges,
    createdAt: previewMeta.createdAt,
    interests: detailsPreview?.interests ?? [],
    languages: detailsPreview?.languages ?? [],
    links: detailsPreview?.links ?? [],
    song: detailsPreview?.song ?? null,
    layout: detailsPreview?.layout ?? [],
    tagInfo,
  };

  return (
    <div className="h-[100dvh] bg-background settings-page flex flex-col sm:flex-row">
      {/* Left rail — section nav (full-height on desktop, top strip on mobile) */}
      <div className="sm:w-60 lg:w-64 flex-shrink-0 border-b sm:border-b-0 sm:border-r border-sidebar-border flex flex-col min-h-0">
        <div className="flex items-center gap-2.5 px-4 h-14 pt-[env(safe-area-inset-top)] border-b border-sidebar-border flex-shrink-0">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => navigate("/")}
            className="h-8 w-8 -ml-1 flex-shrink-0"
            aria-label="Back to chat"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold truncate flex items-center gap-1.5">
              <Settings2 className="h-4 w-4 text-primary flex-shrink-0" />
              User Settings
            </h1>
            <p className="text-[11px] text-muted-foreground truncate">Profile, privacy &amp; preferences</p>
          </div>
        </div>
        <h2 className="sr-only">Account preferences</h2>
        <div className="relative px-3 pt-3">
          <Search className="pointer-events-none absolute left-5 top-[30px] h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={settingsQuery}
            onChange={(e) => {
              setSettingsQuery(e.target.value);
              setSearchActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (settingsSearchResults.length === 0) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSearchActiveIdx((i) => (i + 1) % settingsSearchResults.length);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSearchActiveIdx(
                  (i) => (i - 1 + settingsSearchResults.length) % settingsSearchResults.length,
                );
              } else if (e.key === "Enter") {
                const target =
                  settingsSearchResults[Math.min(searchActiveIdx, settingsSearchResults.length - 1)];
                if (target) goToSetting(target.section, target.anchor);
              }
            }}
            placeholder="Search settings"
            className="h-9 border-transparent bg-muted/70 pl-9"
            aria-label="Search settings"
          />
          {settingsQuery.trim() && (
            <div className="absolute inset-x-3 top-full z-20 mt-1 overflow-hidden rounded-lg border border-border bg-popover shadow-xl">
              {settingsSearchResults.length === 0 ? (
                <p className="px-3 py-2.5 text-sm text-muted-foreground">
                  No settings match “{settingsQuery.trim()}”
                </p>
              ) : (
                settingsSearchResults.map((result, idx) => (
                  <button
                    key={`${result.section}-${result.anchor}`}
                    type="button"
                    className={cn(
                      "flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors",
                      idx === Math.min(searchActiveIdx, settingsSearchResults.length - 1)
                        ? "bg-accent"
                        : "hover:bg-accent/60",
                    )}
                    onMouseEnter={() => setSearchActiveIdx(idx)}
                    onClick={() => goToSetting(result.section, result.anchor)}
                  >
                    <span className="flex-1 truncate">{result.label}</span>
                    <span className="text-xs capitalize text-muted-foreground">
                      {SECTIONS.find((s) => s.id === result.section)?.label ?? result.section}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
        <nav aria-label="Settings sections" className="min-h-0 sm:flex-1 sm:overflow-y-auto">
          <div className="flex gap-1 overflow-x-auto sm:flex-col sm:overflow-visible p-2.5 sm:space-y-0.5">
            {SECTIONS.map((section) => (
              <button
                key={section.id}
                type="button"
                onClick={() => setActiveSection(section.id)}
                className={cn(
                  "flex items-center gap-2.5 whitespace-nowrap sm:w-full rounded-lg px-3 py-1.5 text-sm font-medium transition-colors text-left",
                  activeSection === section.id
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                )}
              >
                <section.icon className="h-[18px] w-[18px] flex-shrink-0" />
                {section.label}
              </button>
            ))}
          </div>
        </nav>
        {/* Sticky footer user block (desktop) */}
        <div className="hidden sm:flex border-t border-sidebar-border p-3 items-center gap-2 flex-shrink-0">
          <Avatar className="h-8 w-8 flex-shrink-0">
            {signedFooterAvatar && <AvatarImage src={signedFooterAvatar} />}
            <AvatarFallback className="text-xs">
              {(currentUsername || user?.email || "?")[0]?.toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium truncate">{currentUsername || user?.email || "Signed in"}</p>
            <p className="text-[10px] text-muted-foreground truncate">{user?.email ?? ""}</p>
          </div>
        </div>
      </div>

      {/* Content pane */}
      <div className="flex-1 min-w-0 min-h-0 overflow-y-auto">
        {showPreviewRail ? (
          <div className="mx-auto flex w-full max-w-[1400px] items-start gap-8 px-4 py-6 sm:px-6">
            <div className="settings-pane min-w-0 w-full max-w-[920px] flex-1 [&_h3]:text-lg [&_h3_svg]:h-[18px] [&_h3_svg]:w-[18px]">
              {SECTIONS.find((section) => section.id === activeSection)?.content}
            </div>
            <aside className="sticky top-6 hidden w-[320px] flex-shrink-0 xl:block 2xl:w-[360px]" aria-label="Profile preview">
              <div className="mb-2 flex items-center gap-2">
                <Eye className="h-4 w-4 text-muted-foreground" />
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Live preview</p>
                <span className="ml-auto flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                  </span>
                  Live
                </span>
              </div>
              <div className="rounded-2xl shadow-2xl shadow-black/50">
                <ProfileCardPreview data={previewData} />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Updates as you edit — this is exactly what visitors see. It stays here while you scroll.
              </p>
            </aside>
          </div>
        ) : (
          <div className="settings-pane mx-auto max-w-3xl px-4 py-6 sm:px-6 [&_h3]:text-lg [&_h3_svg]:h-[18px] [&_h3_svg]:w-[18px]">
            {SECTIONS.find((section) => section.id === activeSection)?.content}
          </div>
        )}
      </div>

      {cropFile && (
        <AvatarCropDialog
          open={!!cropFile}
          file={cropFile}
          onCancel={() => setCropFile(null)}
          onCropped={handleCroppedUpload}
          title="Crop your profile picture"
        />
      )}

      <AlertDialog open={!!bannerVideo} onOpenChange={(open) => { if (!open) setBannerVideo(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Use this video as your banner?</AlertDialogTitle>
            <AlertDialogDescription>
              {bannerVideo
                ? `${bannerVideo.file.name} — ${(bannerVideo.durationMs / 1000).toFixed(1)}s, ${(bannerVideo.file.size / (1024 * 1024)).toFixed(1)} MB. It will play muted and looped on your profile.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleBannerVideoUpload}>Upload</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {cropBannerFile && (
        <AvatarCropDialog
          open={!!cropBannerFile}
          file={cropBannerFile}
          onCancel={() => setCropBannerFile(null)}
          onCropped={handleCroppedBannerUpload}
          aspect={BANNER_ASPECT}
          shape="rect"
          title="Crop your banner"
          outputWidth={1500}
        />
      )}

    </div>
  );
}
