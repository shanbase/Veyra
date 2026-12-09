import { useRef, useState } from "react";
import { ExternalLink, Music } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { SignedChatImage } from "@/components/chat/media/SignedChatImage";
import { MessageMarkdown } from "@/components/chat/messages/MessageMarkdown";
import { stripBioHeadings } from "@/lib/chat/bio";
import { useSignedChatUrl } from "@/hooks/useSignedChatUrl";
import { isStatusActive, type CustomStatusData } from "@/lib/chat/customStatus";
import {
  parseProfileLayout,
  type ProfileLanguage,
  type ProfileLayoutSection,
  type ProfileSong,
} from "@/lib/chat/profileFields";
import { resolveProfileBadges } from "@/lib/chat/badges";
import { BadgeBar } from "@/components/profile/BadgeBar";
import { ProfileSongDisc } from "@/components/profile/ProfileSongDisc";
import { ServerTagPill } from "@/components/chat/ServerTagPill";
import { hexLuminance, hexToRgba, mixHex } from "@/lib/chat/profileGradient";
import { linkIconForUrl } from "@/lib/chat/profileLinks";
import type { ProfileGradient } from "@/components/settings/GradientCard";

export interface ProfilePreviewLink {
  id: string;
  label: string;
  url: string;
}

export interface ProfilePreviewData {
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  bannerMediaKind: "image" | "video";
  gradient: ProfileGradient;
  bio: string | null;
  pronouns: string | null;
  statusMode: string | null;
  customStatus: CustomStatusData | null;
  badges: unknown;
  createdAt: string | null;
  interests: string[];
  languages: ProfileLanguage[];
  links: ProfilePreviewLink[];
  song: ProfileSong | null;
  layout: ProfileLayoutSection[];
  tagInfo: { name: string; badge: string | null; color: string | null } | null;
}

/**
 * Live, read-only mirror of the profile card as viewers see it in
 * UserProfileDialog. Used by Settings so edits show up instantly in the
 * sticky preview rail. Keep the markup in sync with the dialog card.
 */
export function ProfileCardPreview({ data }: { data: ProfilePreviewData }) {
  const songAudioRef = useRef<HTMLAudioElement>(null);
  const [songPlaying, setSongPlaying] = useState(false);
  const signedAvatarUrl = useSignedChatUrl(data.avatarUrl);

  const grad = data.gradient;
  const gradActive = !!grad?.enabled;
  const gradientCss = `linear-gradient(${grad.angle ?? 0}deg, ${grad.from}, ${grad.to})`;
  const avgLum = (hexLuminance(grad.from) + hexLuminance(grad.to)) / 2;
  const onLight = avgLum > 0.5;
  const textColor = gradActive ? (onLight ? "#000000" : "#ffffff") : undefined;
  const mutedTextColor = gradActive
    ? onLight
      ? "rgba(0,0,0,0.7)"
      : "rgba(255,255,255,0.75)"
    : undefined;

  const hasBanner = !!data.bannerUrl;
  const bannerFadeColor = gradActive ? mixHex(grad.from, grad.to, 0.6) : "hsl(var(--background))";
  const bannerFade = `linear-gradient(to bottom, transparent 42%, ${bannerFadeColor} 80%, transparent 100%)`;

  const displayName = data.displayName || data.username || "User";
  const statusModeLabel =
    data.statusMode === "idle"
      ? "Idle"
      : data.statusMode === "do_not_disturb"
        ? "Do not disturb"
        : null;
  const joined = data.createdAt
    ? new Date(data.createdAt).toLocaleDateString(undefined, {
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : null;
  const layoutOrder = parseProfileLayout(data.layout as unknown as never);
  const customActive = isStatusActive(data.customStatus);

  const renderSection = (section: ProfileLayoutSection) => {
    const baseStyle = textColor ? { color: textColor } : undefined;
    switch (section) {
      case "bio":
        return data.bio ? (
          <div key="bio" className="mt-4 w-full text-left text-sm break-words" style={baseStyle}>
            <MessageMarkdown content={stripBioHeadings(data.bio)} />
          </div>
        ) : null;
      case "links":
        return data.links.length ? (
          <div key="links" className="mt-4 w-full space-y-1.5">
            {data.links.map((link) => {
              const Icon = linkIconForUrl(link.url);
              return (
                <span
                  key={link.id}
                  className="flex items-center gap-2.5 rounded-lg border border-border/60 bg-muted/40 px-3 py-2 text-sm"
                  style={baseStyle}
                >
                  <Icon className="h-4 w-4 flex-shrink-0" />
                  <span className="min-w-0 flex-1 truncate font-medium">{link.label}</span>
                  <ExternalLink className="h-3.5 w-3.5 flex-shrink-0 opacity-50" />
                </span>
              );
            })}
          </div>
        ) : null;
      case "interests":
        return data.interests.length ? (
          <div key="interests" className="mt-4 flex flex-wrap gap-1.5">
            {data.interests.map((tag) => (
              <span key={tag} className="rounded-full bg-muted px-2.5 py-0.5 text-xs">{tag}</span>
            ))}
          </div>
        ) : null;
      case "languages":
        return data.languages.length ? (
          <div key="languages" className="mt-4 w-full text-sm" style={mutedTextColor ? { color: mutedTextColor } : undefined}>
            <p className="text-xs uppercase tracking-wide opacity-70 mb-1">Languages</p>
            <p>{data.languages.map((entry) => entry.label).join(", ")}</p>
          </div>
        ) : null;
      case "song":
        return data.song ? (
          <p key="song" className="mt-4 flex items-center gap-1.5 text-sm" style={baseStyle}>
            <Music className="h-3.5 w-3.5 opacity-70" />
            {data.song.title}{data.song.artist ? ` — ${data.song.artist}` : ""}
          </p>
        ) : null;
      default:
        return null;
    }
  };

  return (
    <div
      className={`w-full overflow-hidden rounded-2xl ${gradActive ? "border-0" : "border border-border bg-card"}`}
      style={
        gradActive
          ? {
              background: `${gradientCss} padding-box, ${gradientCss} border-box`,
              color: textColor,
              border: "4px solid transparent",
            }
          : undefined
      }
    >
      {/* Banner — same 2:1 aspect box and gradient melt as the dialog card. */}
      <div
        className={`relative w-full ${
          hasBanner || gradActive ? "aspect-[2/1]" : "h-28 sm:h-32"
        } ${hasBanner || !gradActive ? "bg-muted" : ""}`}
      >
        <div className="absolute inset-0 overflow-hidden [&>span]:block [&>span]:h-full">
          {data.song && (
            <div className="absolute left-3 top-3 z-10">
              <ProfileSongDisc song={data.song} audioRef={songAudioRef} playing={songPlaying} />
              <audio
                ref={songAudioRef}
                preload="none"
                src={data.song.url}
                className="hidden"
                onPlay={() => setSongPlaying(true)}
                onPause={() => setSongPlaying(false)}
                onEnded={() => setSongPlaying(false)}
              />
            </div>
          )}
          {data.bannerUrl && data.bannerMediaKind === "video" ? (
            <video src={data.bannerUrl} autoPlay muted loop playsInline className="h-full w-full object-cover" />
          ) : data.bannerUrl ? (
            <SignedChatImage src={data.bannerUrl} alt="" className="h-full w-full object-cover" placeholderClassName="h-full w-full" />
          ) : null}
          {hasBanner && gradActive && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                background: `linear-gradient(to bottom, ${hexToRgba(grad.to, 0.3)}, transparent 40%), linear-gradient(0deg, ${hexToRgba(grad.from, 0.16)}, ${hexToRgba(grad.to, 0.1)})`,
              }}
            />
          )}
        </div>
        {hasBanner && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 -bottom-12 top-0"
            style={{ background: bannerFade }}
          />
        )}
      </div>

      <div className="px-4 sm:px-5 pb-5 -mt-12 flex flex-col items-start text-left">
        <div className="relative flex items-start gap-3">
          <Avatar className="h-20 w-20 border-4 border-background shadow-md flex-shrink-0">
            {signedAvatarUrl && <AvatarImage src={signedAvatarUrl} />}
            <AvatarFallback className="text-2xl">
              {data.username?.[0]?.toUpperCase() || "?"}
            </AvatarFallback>
          </Avatar>
          {customActive && data.customStatus && (
            <div className="mt-2 w-fit max-w-[13rem] rounded-2xl border border-border bg-popover px-3.5 py-2 text-popover-foreground shadow-md">
              <div className="flex items-start gap-1.5">
                {data.customStatus.custom_status_emoji && (
                  <span className="text-base leading-tight flex-shrink-0">{data.customStatus.custom_status_emoji}</span>
                )}
                <span className="text-sm leading-snug break-words min-w-0 line-clamp-2">
                  {data.customStatus.custom_status_text}
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="mt-3 space-y-1 w-full">
          <h3
            className="text-lg font-semibold leading-tight"
            style={textColor ? { color: textColor } : undefined}
          >
            {displayName}
          </h3>
          {data.username && (
            <p
              className="text-sm text-muted-foreground"
              style={mutedTextColor ? { color: mutedTextColor } : undefined}
            >
              @{data.username}
            </p>
          )}
          {data.tagInfo && (
            <div className="pt-1">
              <ServerTagPill badge={data.tagInfo.badge} name={data.tagInfo.name} color={data.tagInfo.color} />
            </div>
          )}
          {data.pronouns && (
            <p
              className="text-xs text-muted-foreground"
              style={mutedTextColor ? { color: mutedTextColor } : undefined}
            >
              {data.pronouns}
            </p>
          )}
          {statusModeLabel && (
            <p
              className="text-xs text-muted-foreground"
              style={mutedTextColor ? { color: mutedTextColor } : undefined}
            >
              {statusModeLabel}
            </p>
          )}
          <BadgeBar
            badges={resolveProfileBadges(data.badges, data.createdAt)}
            className="mt-2"
            maxVisible={8}
          />
        </div>

        {layoutOrder.map((section) => renderSection(section))}

        {joined && (
          <p
            className="mt-3 text-xs text-muted-foreground"
            style={mutedTextColor ? { color: mutedTextColor } : undefined}
          >
            Joined {joined}
          </p>
        )}
      </div>
    </div>
  );
}
