import { useCallback, useEffect, useRef, useState } from "react";
import { PROFILE_SONG_AUTOPLAY_KEY, profileSongAutoplayEnabled } from "@/lib/chat/profileFields";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, syncAuthUserProfile } from "@/hooks/useAuth";
import { refreshAuthUser, type AuthProfilePatch } from "@/lib/api/authApi";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { AlignLeft, ArrowDown, ArrowUp, AtSign, Award, Check, Disc3, Facebook, Gamepad2, Github, Globe, GripVertical, Instagram, Languages as LanguagesIcon, Link2, Linkedin, ListMusic, Loader2, MessageCircle, MessageSquare, Music, Music2, Plus, Search, Sparkles, Tags, Trash2, Twitch, Twitter, Users, X, Youtube, type LucideIcon } from "lucide-react";
import {
  PROFILE_LAYOUT_SECTIONS,
  STATUS_MODES,
  parseLanguages,
  parseProfileLayout,
  parseProfileSong,
  parseStringArray,
  type ProfileLayoutSection,
  type ProfileSong,
  type StatusMode,
} from "@/lib/chat/profileFields";

const MAX_INTERESTS = 10;
const MAX_INTEREST_LENGTH = 32;
const MAX_LANGUAGES = 10;
const MAX_LINKS = 10;

const INTEREST_SUGGESTIONS = [
  "music", "coding", "gaming", "f1", "art", "drawing", "photography", "anime",
  "movies", "books", "reading", "writing", "football", "basketball", "fitness",
  "gym", "cooking", "travel", "nature", "tech", "ai", "science", "history",
  "design", "editing", "singing", "dancing", "chess", "minecraft", "valorant",
  "roblox", "fortnite", "guitar", "piano", "drums", "streaming", "cosplay",
  "fashion", "cars", "bikes", "space", "astronomy", "math", "puzzles",
  "camping", "fishing", "skateboarding", "coffee",
];

const LANGUAGE_SUGGESTIONS: { code: string; label: string }[] = [
  { code: "en", label: "English" }, { code: "tl", label: "Tagalog" }, { code: "fil", label: "Filipino" },
  { code: "es", label: "Spanish" }, { code: "fr", label: "French" }, { code: "de", label: "German" },
  { code: "it", label: "Italian" }, { code: "pt", label: "Portuguese" }, { code: "nl", label: "Dutch" },
  { code: "ru", label: "Russian" }, { code: "ja", label: "Japanese" }, { code: "ko", label: "Korean" },
  { code: "zh", label: "Chinese (Mandarin)" }, { code: "ar", label: "Arabic" }, { code: "hi", label: "Hindi" },
  { code: "id", label: "Indonesian" }, { code: "ms", label: "Malay" }, { code: "th", label: "Thai" },
  { code: "vi", label: "Vietnamese" }, { code: "tr", label: "Turkish" }, { code: "pl", label: "Polish" },
  { code: "uk", label: "Ukrainian" }, { code: "sv", label: "Swedish" }, { code: "no", label: "Norwegian" },
  { code: "da", label: "Danish" }, { code: "fi", label: "Finnish" }, { code: "cs", label: "Czech" },
  { code: "sk", label: "Slovak" }, { code: "hu", label: "Hungarian" }, { code: "el", label: "Greek" },
  { code: "he", label: "Hebrew" }, { code: "fa", label: "Persian" }, { code: "ur", label: "Urdu" },
  { code: "bn", label: "Bengali" }, { code: "ta", label: "Tamil" }, { code: "te", label: "Telugu" },
  { code: "mr", label: "Marathi" }, { code: "gu", label: "Gujarati" }, { code: "kn", label: "Kannada" },
  { code: "ml", label: "Malayalam" }, { code: "pa", label: "Punjabi" }, { code: "sw", label: "Swahili" },
  { code: "ro", label: "Romanian" }, { code: "bg", label: "Bulgarian" }, { code: "hr", label: "Croatian" },
  { code: "sr", label: "Serbian" }, { code: "sl", label: "Slovenian" }, { code: "et", label: "Estonian" },
  { code: "lv", label: "Latvian" }, { code: "lt", label: "Lithuanian" }, { code: "ca", label: "Catalan" },
  { code: "ga", label: "Irish" }, { code: "cy", label: "Welsh" }, { code: "is", label: "Icelandic" },
  { code: "af", label: "Afrikaans" }, { code: "az", label: "Azerbaijani" }, { code: "be", label: "Belarusian" },
  { code: "eo", label: "Esperanto" },
];

interface LinkPlatform {
  label: string;
  icon: LucideIcon;
  prefix: string;
  placeholder: string;
}

const LINK_PLATFORMS: LinkPlatform[] = [
  { label: "Website", icon: Globe, prefix: "https://", placeholder: "https://your-site.com" },
  { label: "GitHub", icon: Github, prefix: "https://github.com/", placeholder: "https://github.com/username" },
  { label: "X (Twitter)", icon: Twitter, prefix: "https://x.com/", placeholder: "https://x.com/handle" },
  { label: "YouTube", icon: Youtube, prefix: "https://youtube.com/", placeholder: "https://youtube.com/@channel" },
  { label: "Twitch", icon: Twitch, prefix: "https://twitch.tv/", placeholder: "https://twitch.tv/channel" },
  { label: "Instagram", icon: Instagram, prefix: "https://instagram.com/", placeholder: "https://instagram.com/handle" },
  { label: "TikTok", icon: Music2, prefix: "https://tiktok.com/@", placeholder: "https://tiktok.com/@handle" },
  { label: "Discord", icon: MessageCircle, prefix: "https://discord.com/users/", placeholder: "Paste a Discord profile URL" },
  { label: "Steam", icon: Gamepad2, prefix: "https://steamcommunity.com/id/", placeholder: "https://steamcommunity.com/id/name" },
  { label: "Spotify", icon: Disc3, prefix: "https://open.spotify.com/", placeholder: "https://open.spotify.com/artist/…" },
  { label: "Reddit", icon: MessageSquare, prefix: "https://reddit.com/user/", placeholder: "https://reddit.com/user/name" },
  { label: "LinkedIn", icon: Linkedin, prefix: "https://linkedin.com/in/", placeholder: "https://linkedin.com/in/name" },
  { label: "Facebook", icon: Facebook, prefix: "https://facebook.com/", placeholder: "https://facebook.com/name" },
  { label: "Bluesky", icon: AtSign, prefix: "https://bsky.app/profile/", placeholder: "https://bsky.app/profile/handle" },
];

const LINK_HOST_ICONS: { host: string; icon: LucideIcon }[] = [
  { host: "github.com", icon: Github },
  { host: "x.com", icon: Twitter },
  { host: "twitter.com", icon: Twitter },
  { host: "youtube.com", icon: Youtube },
  { host: "youtu.be", icon: Youtube },
  { host: "twitch.tv", icon: Twitch },
  { host: "instagram.com", icon: Instagram },
  { host: "tiktok.com", icon: Music2 },
  { host: "discord.com", icon: MessageCircle },
  { host: "discord.gg", icon: MessageCircle },
  { host: "steamcommunity.com", icon: Gamepad2 },
  { host: "steampowered.com", icon: Gamepad2 },
  { host: "open.spotify.com", icon: Disc3 },
  { host: "spotify.com", icon: Disc3 },
  { host: "reddit.com", icon: MessageSquare },
  { host: "linkedin.com", icon: Linkedin },
  { host: "facebook.com", icon: Facebook },
  { host: "fb.com", icon: Facebook },
  { host: "bsky.app", icon: AtSign },
];

function linkIconForUrl(url: string): LucideIcon {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return LINK_HOST_ICONS.find((entry) => host === entry.host || host.endsWith(`.${entry.host}`))?.icon ?? Globe;
  } catch {
    return Globe;
  }
}

const PROFILE_SECTION_ICONS: Record<ProfileLayoutSection, LucideIcon> = {
  bio: AlignLeft,
  banner: Globe,
  links: Link2,
  interests: Tags,
  languages: LanguagesIcon,
  song: Music,
  custom_status: Sparkles,
  badges: Award,
};

export interface ProfileDetailsPreview {
  statusMode: StatusMode;
  interests: string[];
  languages: { code: string; label: string }[];
  links: { id: string; label: string; url: string }[];
  song: ProfileSong | null;
  layout: ProfileLayoutSection[];
}

interface ProfileLinkRow {
  id: string;
  label: string;
  url: string;
  position: number;
}

interface LinkDraft {
  label: string;
  url: string;
}

interface LanguageDraft {
  code: string;
  label: string;
}

interface SongResult {
  trackId: number;
  trackName: string;
  artistName: string;
  previewUrl?: string;
  artworkUrl100?: string;
}

export function ProfileDetailsEditor({ onPreviewChange }: { onPreviewChange?: (partial: ProfileDetailsPreview) => void }) {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const previewCallbackRef = useRef(onPreviewChange);
  previewCallbackRef.current = onPreviewChange;
  const linkUrlInputRef = useRef<HTMLInputElement>(null);

  const [statusMode, setStatusMode] = useState<StatusMode>("online");
  const [savedStatusMode, setSavedStatusMode] = useState<StatusMode>("online");
  const [savingStatus, setSavingStatus] = useState(false);

  const [interests, setInterests] = useState<string[]>([]);
  const [interestInput, setInterestInput] = useState("");
  const [interestQuery, setInterestQuery] = useState("");
  const [savedInterests, setSavedInterests] = useState<string[]>([]);
  const [savingInterests, setSavingInterests] = useState(false);

  const [languages, setLanguages] = useState<LanguageDraft[]>([]);
  const [languageQuery, setLanguageQuery] = useState("");
  const [savedLanguages, setSavedLanguages] = useState<LanguageDraft[]>([]);
  const [savingLanguages, setSavingLanguages] = useState(false);

  const [links, setLinks] = useState<ProfileLinkRow[]>([]);
  const [linkDraft, setLinkDraft] = useState<LinkDraft>({ label: "", url: "" });
  const [savingLink, setSavingLink] = useState(false);

  const [song, setSong] = useState<ProfileSong | null>(null);
  const [songDraft, setSongDraft] = useState({ title: "", artist: "", url: "", artwork_url: "" });
  const [savingSong, setSavingSong] = useState(false);
  const [songQuery, setSongQuery] = useState("");
  const [songResults, setSongResults] = useState<SongResult[] | null>(null);
  const [songSearching, setSongSearching] = useState(false);
  const [autoplaySongs, setAutoplaySongs] = useState(() => profileSongAutoplayEnabled());

  const [layout, setLayout] = useState<ProfileLayoutSection[]>([]);
  const [savedLayout, setSavedLayout] = useState<ProfileLayoutSection[]>([]);
  const [savingLayout, setSavingLayout] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const [{ data: profile }, { data: linkRows }] = await Promise.all([
      supabase
        .from("profiles")
        .select("status_mode, interests, languages_spoken, profile_song, profile_layout")
        .eq("id", user.id)
        .maybeSingle(),
      supabase.from("profile_links").select("id, label, url, position").eq("user_id", user.id).order("position", { ascending: true }),
    ]);
    if (profile) {
      const mode = (profile.status_mode as StatusMode) || "online";
      setStatusMode(mode);
      setSavedStatusMode(mode);
      const tags = parseStringArray(profile.interests);
      setInterests(tags);
      setSavedInterests(tags);
      const langs = parseLanguages(profile.languages_spoken).map((entry) => ({ code: entry.code, label: entry.label }));
      setLanguages(langs);
      setSavedLanguages(langs);
      const storedSong = parseProfileSong(profile.profile_song);
      setSong(storedSong);
      setSongDraft(storedSong
        ? { title: storedSong.title, artist: storedSong.artist, url: storedSong.url, artwork_url: storedSong.artwork_url ?? "" }
        : { title: "", artist: "", url: "", artwork_url: "" });
      const order = parseProfileLayout(profile.profile_layout);
      setLayout(order);
      setSavedLayout(order);
    }
    setLinks((linkRows as ProfileLinkRow[]) || []);
    setLoading(false);
  }, [user]);

  useEffect(() => { void load(); }, [load]);

  // Report every draft change up to Settings so the sticky profile preview
  // updates live (unsaved drafts included — that is the point of a preview).
  useEffect(() => {
    const effectiveSong: ProfileSong | null = songDraft.url.trim()
      ? {
          title: songDraft.title.trim() || "Untitled",
          artist: songDraft.artist.trim(),
          url: songDraft.url.trim(),
          ...(songDraft.artwork_url.trim() ? { artwork_url: songDraft.artwork_url.trim() } : {}),
        }
      : song;
    previewCallbackRef.current?.({
      statusMode,
      interests,
      languages: languages.filter((entry) => entry.label.trim()),
      links: links.map((link) => ({ id: link.id, label: link.label, url: link.url })),
      song: effectiveSong,
      layout,
    });
  }, [statusMode, interests, languages, links, song, songDraft, layout]);

  const updateProfile = async (values: Record<string, any>, successMessage: string) => {
    if (!user) return false;
    const { error } = await supabase.from("profiles").update(values as any).eq("id", user.id);
    if (error) {
      toast.error(error.message || "Could not save profile");
      return false;
    }
    const authPatch: AuthProfilePatch = {};
    if (typeof values.username === "string") authPatch.username = values.username;
    if (typeof values.display_name === "string") authPatch.display_name = values.display_name;
    if (values.avatar_url === null || typeof values.avatar_url === "string") authPatch.avatar_url = values.avatar_url;
    if (Object.keys(authPatch).length) {
      syncAuthUserProfile(authPatch);
      void refreshAuthUser();
    }
    toast.success(successMessage);
    return true;
  };

  const saveStatusMode = async () => {
    setSavingStatus(true);
    if (await updateProfile({ status_mode: statusMode }, "Status mode updated")) setSavedStatusMode(statusMode);
    setSavingStatus(false);
  };

  const addInterest = () => {
    const tag = interestInput.trim().toLowerCase();
    if (!tag) return;
    if (tag.length > MAX_INTEREST_LENGTH) {
      toast.error(`Interests must be ${MAX_INTEREST_LENGTH} characters or fewer.`);
      return;
    }
    if (interests.includes(tag)) { setInterestInput(""); return; }
    if (interests.length >= MAX_INTERESTS) {
      toast.error(`You can add up to ${MAX_INTERESTS} interests.`);
      return;
    }
    setInterests((prev) => [...prev, tag]);
    setInterestInput("");
  };

  const toggleInterest = (tag: string) => {
    const normalized = tag.trim().toLowerCase();
    if (!normalized) return;
    if (interests.includes(normalized)) {
      setInterests((prev) => prev.filter((t) => t !== normalized));
      return;
    }
    if (interests.length >= MAX_INTERESTS) {
      toast.error(`You can add up to ${MAX_INTERESTS} interests.`);
      return;
    }
    setInterests((prev) => [...prev, normalized]);
  };

  const saveInterests = async () => {
    setSavingInterests(true);
    if (await updateProfile({ interests }, "Interests updated")) setSavedInterests(interests);
    setSavingInterests(false);
  };

  const toggleLanguage = (entry: { code: string; label: string }) => {
    const isSelected = languages.some(
      (existing) =>
        (entry.code && existing.code.toLowerCase() === entry.code.toLowerCase()) ||
        existing.label.toLowerCase() === entry.label.toLowerCase(),
    );
    if (isSelected) {
      setLanguages((prev) =>
        prev.filter(
          (existing) =>
            !(entry.code && existing.code.toLowerCase() === entry.code.toLowerCase()) &&
            existing.label.toLowerCase() !== entry.label.toLowerCase(),
        ),
      );
      return;
    }
    if (languages.length >= MAX_LANGUAGES) {
      toast.error(`You can add up to ${MAX_LANGUAGES} languages.`);
      return;
    }
    setLanguages((prev) => [...prev, { code: entry.code, label: entry.label }]);
  };

  const saveLanguages = async () => {
    const cleaned = languages
      .map((entry) => ({ code: entry.code.trim().toLowerCase(), label: entry.label.trim() }))
      .filter((entry) => entry.label);
    if (cleaned.length > MAX_LANGUAGES) {
      toast.error(`You can add up to ${MAX_LANGUAGES} languages.`);
      return;
    }
    setSavingLanguages(true);
    if (await updateProfile({ languages_spoken: cleaned }, "Languages updated")) setSavedLanguages(cleaned);
    setSavingLanguages(false);
  };

  const pickLinkPlatform = (platform: LinkPlatform) => {
    setLinkDraft((prev) => ({
      label: platform.label,
      url: prev.url.trim() && !LINK_PLATFORMS.some((entry) => prev.url.startsWith(entry.prefix))
        ? prev.url
        : platform.prefix,
    }));
    linkUrlInputRef.current?.focus();
  };

  const addLink = async () => {
    if (!user) return;
    const label = linkDraft.label.trim();
    let url = linkDraft.url.trim();
    if (!label || label.length > 80) { toast.error("Link label is required (80 characters max)."); return; }
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("bad protocol");
    } catch {
      toast.error("Enter a valid link, e.g. github.com/you — https:// is added for you.");
      return;
    }
    if (url.length > 2048) { toast.error("Link is too long."); return; }
    if (links.length >= MAX_LINKS) { toast.error(`You can add up to ${MAX_LINKS} links.`); return; }
    setSavingLink(true);
    const { data, error } = await supabase
      .from("profile_links")
      .insert({ user_id: user.id, label, url, position: links.length } as any)
      .select("id, label, url, position")
      .single();
    setSavingLink(false);
    if (error) { toast.error(error.message || "Could not add link"); return; }
    setLinks((prev) => [...prev, data as ProfileLinkRow]);
    setLinkDraft({ label: "", url: "" });
    toast.success("Link added");
  };

  const removeLink = async (id: string) => {
    const { error } = await supabase.from("profile_links").delete().eq("id", id);
    if (error) { toast.error(error.message || "Could not remove link"); return; }
    setLinks((prev) => prev.filter((link) => link.id !== id));
  };

  const moveLink = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= links.length) return;
    const prevLinks = links;
    const next = [...links];
    [next[index], next[target]] = [next[target], next[index]];
    setLinks(next);
    const [moved, displaced] = [next[target], next[index]];
    const results = await Promise.all([
      supabase.from("profile_links").update({ position: target } as any).eq("id", moved.id),
      supabase.from("profile_links").update({ position: index } as any).eq("id", displaced.id),
    ]);
    if (results.some((result) => result.error)) {
      setLinks(prevLinks);
      toast.error("Could not reorder link");
    }
  };

  const saveSong = async () => {
    const title = songDraft.title.trim();
    const artist = songDraft.artist.trim();
    const url = songDraft.url.trim();
    const artwork = songDraft.artwork_url.trim();
    if (!title || !url) { toast.error("Song title and URL are required."); return; }
    if (!/^https:\/\//i.test(url)) { toast.error("Song URL must be https."); return; }
    if (artwork && !/^https:\/\//i.test(artwork)) { toast.error("Artwork URL must be https."); return; }
    const value: ProfileSong = { title, artist, url, ...(artwork ? { artwork_url: artwork } : {}) };
    setSavingSong(true);
    if (await updateProfile({ profile_song: value }, "Profile song saved")) setSong(value);
    setSavingSong(false);
  };

  // Free catalog search via the iTunes Search API — no key required. Returns
  // ~30s preview MP3s plus artwork, which is what profile_song stores.
  // Debounced: results appear as you type, no Search button needed.
  useEffect(() => {
    const term = songQuery.trim();
    if (!term) {
      setSongResults(null);
      setSongSearching(false);
      return;
    }
    setSongSearching(true);
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(
          `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=8`,
        );
        const data = await response.json();
        setSongResults(((data?.results || []) as SongResult[]).filter((entry) => entry.previewUrl));
      } catch {
        toast.error("Song search failed — check your connection.");
        setSongResults([]);
      }
      setSongSearching(false);
    }, 350);
    return () => clearTimeout(timer);
  }, [songQuery]);

  const pickSong = (result: SongResult) => {
    setSongDraft({
      title: result.trackName.slice(0, 200),
      artist: result.artistName.slice(0, 200),
      url: result.previewUrl!,
      artwork_url: result.artworkUrl100?.replace("100x100bb", "600x600bb") ?? "",
    });
    setSongResults(null);
    setSongQuery("");
  };

  const clearSong = async () => {
    setSavingSong(true);
    if (await updateProfile({ profile_song: null }, "Profile song removed")) {
      setSong(null);
      setSongDraft({ title: "", artist: "", url: "", artwork_url: "" });
    }
    setSavingSong(false);
  };

  const [draggedSectionIndex, setDraggedSectionIndex] = useState<number | null>(null);
  const [dragOverSectionIndex, setDragOverSectionIndex] = useState<number | null>(null);

  const moveSection = (index: number, direction: -1 | 1) => {
    setLayout((prev) => {
      const next = [...prev];
      const target = index + direction;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const dropSection = (targetIndex: number) => {
    if (draggedSectionIndex === null || draggedSectionIndex === targetIndex) {
      setDraggedSectionIndex(null);
      setDragOverSectionIndex(null);
      return;
    }
    setLayout((prev) => {
      const next = [...prev];
      const [moved] = next.splice(draggedSectionIndex, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
    setDraggedSectionIndex(null);
    setDragOverSectionIndex(null);
  };

  const saveLayout = async () => {
    setSavingLayout(true);
    if (await updateProfile({ profile_layout: layout }, "Profile layout saved")) setSavedLayout(layout);
    setSavingLayout(false);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const interestsDirty = JSON.stringify(interests) !== JSON.stringify(savedInterests);
  const languagesDirty = JSON.stringify(languages) !== JSON.stringify(savedLanguages);
  const layoutDirty = JSON.stringify(layout) !== JSON.stringify(savedLayout);

  const filteredInterestSuggestions = INTEREST_SUGGESTIONS.filter(
    (tag) => !interestQuery.trim() || tag.includes(interestQuery.trim().toLowerCase()),
  );
  const filteredLanguageSuggestions = LANGUAGE_SUGGESTIONS.filter(
    (entry) =>
      !languageQuery.trim() ||
      entry.label.toLowerCase().includes(languageQuery.trim().toLowerCase()) ||
      entry.code.toLowerCase().includes(languageQuery.trim().toLowerCase()),
  );
  const customLanguageLabel = languageQuery.trim();
  const hasCustomLanguageMatch =
    !!customLanguageLabel &&
    LANGUAGE_SUGGESTIONS.some(
      (entry) => entry.label.toLowerCase() === customLanguageLabel.toLowerCase(),
    );

  return (
    <div className="space-y-6">
      {/* Status mode */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Users className="h-5 w-5" />Presence mode</CardTitle>
          <CardDescription>Manually set how you appear to friends. Do not disturb also silences notifications (mentions still get through).</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col space-y-3">
          <div className="grid gap-2 sm:grid-cols-3">
            {STATUS_MODES.map((mode) => {
              const dotColor =
                mode.value === "online" ? "bg-emerald-500" : mode.value === "idle" ? "bg-amber-500" : "bg-red-500";
              const selected = statusMode === mode.value;
              return (
                <button
                  key={mode.value}
                  type="button"
                  onClick={() => setStatusMode(mode.value)}
                  aria-pressed={selected}
                  className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                    selected ? "border-primary bg-primary/10" : "border-border hover:bg-muted/50"
                  }`}
                >
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <span className={`h-2 w-2 flex-shrink-0 rounded-full ${dotColor}`} />
                    <span className="flex-1">{mode.label}</span>
                    {selected && <Check className="h-4 w-4 flex-shrink-0 text-primary" />}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">{mode.description}</p>
                </button>
              );
            })}
          </div>
          <div className="mt-auto flex justify-end pt-3">
            <Button onClick={saveStatusMode} disabled={savingStatus || statusMode === savedStatusMode}>
              {savingStatus ? "Saving…" : "Save"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Interests + Languages sit side-by-side to cut the scroll. */}
      <div className="grid items-stretch gap-6 lg:grid-cols-2">
      {/* Interests */}
      <Card className="flex h-full min-w-0 flex-col">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Tags className="h-5 w-5" />Interests</CardTitle>
          <CardDescription>Tap suggestions to add or remove them — or add your own. Shown on your profile (max {MAX_INTERESTS}).</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {interests.length === 0 && (
              <span className="text-xs text-muted-foreground">No interests yet — pick a few below.</span>
            )}
            {interests.map((tag) => (
              <span key={tag} className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-3 py-1 text-xs font-medium text-primary">
                {tag}
                <button type="button" onClick={() => setInterests((prev) => prev.filter((t) => t !== tag))} className="hover:text-destructive" aria-label={`Remove ${tag}`}>
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            <span className="ml-auto text-xs tabular-nums text-muted-foreground">{interests.length}/{MAX_INTERESTS}</span>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={interestQuery}
              onChange={(e) => setInterestQuery(e.target.value)}
              placeholder="Search suggestions…"
              className="pl-9"
              aria-label="Search interest suggestions"
            />
          </div>
          <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-border bg-muted/30 p-2.5">
            {filteredInterestSuggestions.length === 0 && (
              <span className="px-1 py-2 text-xs text-muted-foreground">No suggestions match — add it as your own below.</span>
            )}
            {filteredInterestSuggestions.map((tag) => {
              const selected = interests.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleInterest(tag)}
                  aria-pressed={selected}
                  className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                    selected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background hover:border-primary/60 hover:text-primary"
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
          <div className="flex gap-2">
            <Input
              value={interestInput}
              onChange={(e) => setInterestInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addInterest(); } }}
              placeholder="Or add your own and press Enter"
              maxLength={MAX_INTEREST_LENGTH + 1}
              aria-label="Custom interest"
            />
            <Button variant="outline" onClick={addInterest} disabled={!interestInput.trim()}>
              <Plus className="h-4 w-4" />
            </Button>
          </div>
          <div className="mt-auto flex justify-end pt-3">
            <Button onClick={saveInterests} disabled={savingInterests || !interestsDirty}>
              {savingInterests ? "Saving…" : "Save"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Languages */}
      <Card className="flex h-full min-w-0 flex-col">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><LanguagesIcon className="h-5 w-5" />Languages</CardTitle>
          <CardDescription>Pick the languages you speak — tap again to remove. Shown on your profile (max {MAX_LANGUAGES}).</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {languages.length === 0 && (
              <span className="text-xs text-muted-foreground">No languages yet — pick a few below.</span>
            )}
            {languages.map((entry, index) => (
              <span key={`${entry.code}-${entry.label}-${index}`} className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-3 py-1 text-xs font-medium text-primary">
                {entry.label}
                {entry.code && <span className="font-mono text-[10px] uppercase opacity-60">{entry.code}</span>}
                <button
                  type="button"
                  onClick={() => setLanguages((prev) => prev.filter((_, i) => i !== index))}
                  className="hover:text-destructive"
                  aria-label={`Remove ${entry.label}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            <span className="ml-auto text-xs tabular-nums text-muted-foreground">{languages.length}/{MAX_LANGUAGES}</span>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={languageQuery}
              onChange={(e) => setLanguageQuery(e.target.value)}
              placeholder="Search languages…"
              className="pl-9"
              aria-label="Search languages"
            />
          </div>
          {customLanguageLabel && !hasCustomLanguageMatch && (
            <button
              type="button"
              onClick={() => {
                toggleLanguage({ code: "", label: customLanguageLabel.slice(0, 40) });
                setLanguageQuery("");
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-primary/60 px-2.5 py-1 text-xs text-primary transition-colors hover:bg-primary/10"
            >
              <Plus className="h-3 w-3" /> Add “{customLanguageLabel.slice(0, 40)}” as a custom language
            </button>
          )}
          <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-border bg-muted/30 p-2.5">
            {filteredLanguageSuggestions.length === 0 && (
              <span className="px-1 py-2 text-xs text-muted-foreground">No languages match that search.</span>
            )}
            {filteredLanguageSuggestions.map((entry) => {
              const selected = languages.some(
                (existing) =>
                  (entry.code && existing.code.toLowerCase() === entry.code.toLowerCase()) ||
                  existing.label.toLowerCase() === entry.label.toLowerCase(),
              );
              return (
                <button
                  key={`${entry.code}-${entry.label}`}
                  type="button"
                  onClick={() => toggleLanguage(entry)}
                  aria-pressed={selected}
                  className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                    selected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background hover:border-primary/60 hover:text-primary"
                  }`}
                >
                  {entry.label}
                  <span className="ml-1 font-mono text-[10px] uppercase opacity-60">{entry.code}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-auto flex justify-end pt-3">
            <Button onClick={saveLanguages} disabled={savingLanguages || !languagesDirty}>
              {savingLanguages ? "Saving…" : "Save"}
            </Button>
          </div>
        </CardContent>
      </Card>
      </div>

      {/* Links + Layout share a row; the song card spans full width below them. */}
      <div className="grid items-stretch gap-6 lg:grid-cols-2">
      {/* Social links */}
      <Card className="flex h-full min-w-0 flex-col lg:order-1">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Link2 className="h-5 w-5" />Links</CardTitle>
          <CardDescription>Pick a platform, paste your link — <span className="font-mono text-xs">https://</span> is added automatically. Shown on your profile (max {MAX_LINKS}).</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col space-y-3">
          {links.length === 0 && (
            <p className="text-xs text-muted-foreground">No links yet — add your first one below.</p>
          )}
          {links.map((link, index) => {
            const Icon = linkIconForUrl(link.url);
            return (
              <div key={link.id} className="flex items-center gap-2 rounded-lg border border-border px-2.5 py-2">
                <span className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-md bg-muted">
                  <Icon className="h-4 w-4" />
                </span>
                <span className="w-28 flex-shrink-0 truncate text-sm font-medium">{link.label}</span>
                <a href={link.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-xs text-primary hover:underline">
                  {link.url}
                </a>
                <div className="flex flex-shrink-0 gap-0.5">
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => void moveLink(index, -1)} disabled={index === 0} aria-label={`Move ${link.label} up`}>
                    <ArrowUp className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => void moveLink(index, 1)} disabled={index === links.length - 1} aria-label={`Move ${link.label} down`}>
                    <ArrowDown className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7 hover:text-destructive" onClick={() => void removeLink(link.id)} aria-label={`Remove ${link.label}`}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            );
          })}
          {links.length < MAX_LINKS && (
            <>
              <div className="flex flex-wrap gap-1.5">
                {LINK_PLATFORMS.map((platform) => {
                  const Icon = platform.icon;
                  const active = linkDraft.label === platform.label;
                  return (
                    <button
                      key={platform.label}
                      type="button"
                      onClick={() => pickLinkPlatform(platform)}
                      aria-pressed={active}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-background hover:border-primary/60 hover:text-primary"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {platform.label}
                    </button>
                  );
                })}
              </div>
              <div className="flex gap-2">
                <Input
                  value={linkDraft.label}
                  onChange={(e) => setLinkDraft((prev) => ({ ...prev, label: e.target.value }))}
                  placeholder="Label"
                  className="w-36"
                  maxLength={80}
                  aria-label="Link label"
                />
                <Input
                  ref={linkUrlInputRef}
                  value={linkDraft.url}
                  onChange={(e) => setLinkDraft((prev) => ({ ...prev, url: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === "Enter") void addLink(); }}
                  placeholder="github.com/you or paste a link…"
                  className="flex-1"
                  maxLength={2048}
                  aria-label="Link URL"
                />
                <Button variant="outline" onClick={() => void addLink()} disabled={savingLink || !linkDraft.label.trim() || !linkDraft.url.trim()}>
                  {savingLink ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Profile song */}
      <Card className="min-w-0 lg:order-3 lg:col-span-2">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Music className="h-5 w-5" />Profile song</CardTitle>
          <CardDescription>Search for a song — others hear a ~30s preview on your profile.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={songQuery}
              onChange={(e) => setSongQuery(e.target.value)}
              placeholder="Search songs or artists…"
              className="pl-9 pr-9"
            />
            {songSearching && (
              <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
            )}
          </div>

          {songResults && (
            <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-border">
              {songResults.length === 0 && !songSearching && (
                <p className="px-3 py-3 text-center text-sm text-muted-foreground">No songs with previews found.</p>
              )}
              {songResults.map((result) => (
                <button
                  key={result.trackId}
                  type="button"
                  onClick={() => pickSong(result)}
                  className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted/60"
                >
                  {result.artworkUrl100 ? (
                    <img src={result.artworkUrl100} alt="" className="h-10 w-10 rounded object-cover" />
                  ) : (
                    <span className="grid h-10 w-10 place-items-center rounded bg-muted">
                      <Music className="h-4 w-4 text-muted-foreground" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{result.trackName}</span>
                    <span className="block truncate text-xs text-muted-foreground">{result.artistName}</span>
                  </span>
                </button>
              ))}
            </div>
          )}

          {songDraft.url ? (
            <div className="flex items-center gap-3 rounded-lg border border-border p-3">
              {songDraft.artwork_url ? (
                <img src={songDraft.artwork_url} alt="" className="h-12 w-12 flex-shrink-0 rounded-lg object-cover" />
              ) : (
                <span className="grid h-12 w-12 flex-shrink-0 place-items-center rounded-lg bg-muted">
                  <Music className="h-5 w-5 text-muted-foreground" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{songDraft.title || "Untitled"}</p>
                <p className="truncate text-xs text-muted-foreground">{songDraft.artist || "Custom audio"}</p>
              </div>
            </div>
          ) : null}

          {songDraft.url && (
            <audio controls preload="none" src={songDraft.url} className="w-full" />
          )}

          <details className="rounded-lg border border-border px-3 py-2">
            <summary className="cursor-pointer select-none text-sm text-muted-foreground">
              Custom audio URL
            </summary>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <Input value={songDraft.title} onChange={(e) => setSongDraft((prev) => ({ ...prev, title: e.target.value }))} placeholder="Title" maxLength={200} />
              <Input value={songDraft.artist} onChange={(e) => setSongDraft((prev) => ({ ...prev, artist: e.target.value }))} placeholder="Artist" maxLength={200} />
              <Input value={songDraft.url} onChange={(e) => setSongDraft((prev) => ({ ...prev, url: e.target.value }))} placeholder="Audio URL (https)" className="sm:col-span-2" maxLength={2048} />
              <Input value={songDraft.artwork_url} onChange={(e) => setSongDraft((prev) => ({ ...prev, artwork_url: e.target.value }))} placeholder="Artwork URL (optional, https)" className="sm:col-span-2" maxLength={2048} />
            </div>
          </details>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
            <div>
              <p className="text-sm font-medium">Autoplay profile songs</p>
              <p className="text-xs text-muted-foreground">Start playing a profile's song automatically when you open it. Applies to profiles you view.</p>
            </div>
            <Switch
              checked={autoplaySongs}
              onCheckedChange={(value) => {
                setAutoplaySongs(value);
                try { localStorage.setItem(PROFILE_SONG_AUTOPLAY_KEY, value ? "1" : "0"); } catch { /* ignore */ }
              }}
            />
          </div>
          <div className="flex justify-end gap-2">
            {song && (
              <Button variant="ghost" onClick={clearSong} disabled={savingSong}>Remove</Button>
            )}
            <Button onClick={saveSong} disabled={savingSong || !songDraft.url.trim()}>
              {savingSong ? "Saving…" : song ? "Update" : "Save"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Layout order */}
      <Card className="flex h-full min-w-0 flex-col lg:order-2">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><ListMusic className="h-5 w-5" />Profile layout</CardTitle>
          <CardDescription>Drag sections into the order people see them on your profile — the preview updates as you go.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col space-y-2">
          {layout.map((section, index) => {
            const meta = PROFILE_LAYOUT_SECTIONS.find((entry) => entry.key === section);
            if (!meta) return null;
            const Icon = PROFILE_SECTION_ICONS[section] ?? AlignLeft;
            const isDragged = draggedSectionIndex === index;
            const isDragOver = dragOverSectionIndex === index && draggedSectionIndex !== index;
            return (
              <div
                key={section}
                draggable
                onDragStart={(e) => {
                  setDraggedSectionIndex(index);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", section);
                }}
                onDragEnd={() => {
                  setDraggedSectionIndex(null);
                  setDragOverSectionIndex(null);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  setDragOverSectionIndex(index);
                }}
                onDragLeave={() => setDragOverSectionIndex((prev) => (prev === index ? null : prev))}
                onDrop={(e) => {
                  e.preventDefault();
                  dropSection(index);
                }}
                className={`flex cursor-grab items-center gap-2 rounded-lg border px-3 py-2 transition-colors active:cursor-grabbing ${
                  isDragOver
                    ? "border-primary bg-primary/10"
                    : isDragged
                      ? "border-border opacity-40"
                      : "border-border"
                }`}
              >
                <GripVertical className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                <span className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-md bg-muted">
                  <Icon className="h-4 w-4" />
                </span>
                <span className="flex-1 text-sm">{meta.label}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{index + 1}</span>
                <div className="flex gap-1">
                  <Button variant="ghost" size="icon" className="h-7 w-7" draggable={false} onClick={() => moveSection(index, -1)} disabled={index === 0} aria-label="Move up">
                    <ArrowUp className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7" draggable={false} onClick={() => moveSection(index, 1)} disabled={index === layout.length - 1} aria-label="Move down">
                    <ArrowDown className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
          <div className="mt-auto flex justify-end pt-3">
            <Button onClick={saveLayout} disabled={savingLayout || !layoutDirty}>
              {savingLayout ? "Saving…" : "Save"}
            </Button>
          </div>
        </CardContent>
      </Card>
      </div>
    </div>
  );
}
