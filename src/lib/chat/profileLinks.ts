import {
  AtSign,
  Disc3,
  Facebook,
  Gamepad2,
  Github,
  Globe,
  Instagram,
  Linkedin,
  MessageCircle,
  MessageSquare,
  Music2,
  Twitch,
  Twitter,
  Youtube,
  type LucideIcon,
} from "lucide-react";

export interface LinkPlatform {
  label: string;
  icon: LucideIcon;
  prefix: string;
  placeholder: string;
}

export const LINK_PLATFORMS: LinkPlatform[] = [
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

export function linkIconForUrl(url: string): LucideIcon {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return LINK_HOST_ICONS.find((entry) => host === entry.host || host.endsWith(`.${entry.host}`))?.icon ?? Globe;
  } catch {
    return Globe;
  }
}
