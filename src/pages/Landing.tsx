import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRight,
  BadgeCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Globe,
  LockKeyhole,
  MailCheck,
  Maximize2,
  Megaphone,
  Menu,
  MessageCircle,
  MessagesSquare,
  Mic,
  Monitor,
  Paperclip,
  Server,
  ShieldCheck,
  SmilePlus,
  Smartphone,
  UserPlus,
  UserRound,
  UsersRound,
  Vote,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { BrandMark } from "@/components/landing/BrandMark";
import { IconTile } from "@/components/landing/IconTile";
import { accentGlow, type IconAccent } from "@/components/landing/accents";
import { ProfileCardPreview, type ProfilePreviewData } from "@/components/profile/ProfileCardPreview";
import { parseLanguages, parseProfileLayout, parseProfileSong } from "@/lib/chat/profileFields";
import { cn } from "@/lib/utils";

const PREVIEW_USERNAME = "shanbase";

function parseJsonArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v));
  if (typeof value === "string" && value) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v));
    } catch {
      return [];
    }
  }
  return [];
}

function toPreviewData(j: Record<string, any>): ProfilePreviewData {
  let gradient: ProfilePreviewData["gradient"] = { enabled: false, from: "#000000", to: "#000000", angle: 0 };
  if (typeof j.banner_gradient === "string" && j.banner_gradient) {
    try {
      const g = JSON.parse(j.banner_gradient);
      if (g && typeof g === "object") {
        gradient = {
          enabled: !!g.enabled,
          from: typeof g.from === "string" ? g.from : "#000000",
          to: typeof g.to === "string" ? g.to : "#000000",
          angle: typeof g.angle === "number" ? g.angle : 0,
        };
      }
    } catch {
      // Non-JSON gradient values are ignored (card falls back to plain).
    }
  }
  return {
    username: j.username || PREVIEW_USERNAME,
    displayName: j.display_name ?? null,
    avatarUrl: j.avatar_url ?? null,
    bannerUrl: j.banner_url ?? null,
    bannerMediaKind: j.banner_media_kind === "video" ? "video" : "image",
    gradient,
    bio: j.bio ?? null,
    pronouns: j.pronouns ?? null,
    statusMode: j.status_mode ?? null,
    customStatus: {
      custom_status_text: j.custom_status_text ?? null,
      custom_status_emoji: j.custom_status_emoji ?? null,
      custom_status_expires_at: j.custom_status_expires_at ?? null,
    },
    badges: j.badges ?? null,
    createdAt: j.created_at ? String(j.created_at) : null,
    interests: parseJsonArray(j.interests),
    languages: parseLanguages(j.languages_spoken ?? null),
    links: Array.isArray(j.links)
      ? j.links.map((l: any) => ({ id: String(l.id), label: String(l.label), url: String(l.url) }))
      : [],
    song: parseProfileSong(j.profile_song ?? null),
    layout: parseProfileLayout(j.profile_layout ?? null),
    tagInfo: j.tag
      ? { name: String(j.tag.name), badge: j.tag.icon_url ?? null, color: j.tag.color ?? null }
      : null,
  };
}

type Feature = {
  icon: LucideIcon;
  accent: IconAccent;
  title: string;
  body: string;
};

const features: Feature[] = [
  {
    icon: Server,
    accent: "sky",
    title: "Servers with channels",
    body: "Build a home for your community with categories, text channels, threads, and roles.",
  },
  {
    icon: ShieldCheck,
    accent: "violet",
    title: "Private channels & roles",
    body: "Lock channels down with per-role permissions, timeouts, and slowmode pacing.",
  },
  {
    icon: MessageCircle,
    accent: "emerald",
    title: "Direct messages",
    body: "Fast one-to-one chats with friends, replies, reactions, and read receipts.",
  },
  {
    icon: UsersRound,
    accent: "amber",
    title: "Group chats",
    body: "Conversation aliases, nicknames, and member roles for your crews.",
  },
  {
    icon: Vote,
    accent: "fuchsia",
    title: "Polls",
    body: "Ask the chat anything. Single or multiple choice, with automatic closing.",
  },
  {
    icon: SmilePlus,
    accent: "rose",
    title: "Reactions, replies & pins",
    body: "Emoji reactions, threaded replies, and pinned messages to keep the good stuff easy to find.",
  },
  {
    icon: Paperclip,
    accent: "cyan",
    title: "Media & files",
    body: "Images, videos, GIFs, music, and files up to 25 MB, compressed automatically before upload.",
  },
  {
    icon: Mic,
    accent: "orange",
    title: "Voice messages",
    body: "Record and send voice clips right from the composer on any device.",
  },
  {
    icon: Globe,
    accent: "teal",
    title: "Global chat & Discover",
    body: "A shared lounge for everyone, plus a Discover page for public servers you can browse and join.",
  },
  {
    icon: Megaphone,
    accent: "indigo",
    title: "Announcements",
    body: "An admin-posted channel for news the whole community should not miss.",
  },
  {
    icon: BadgeCheck,
    accent: "sky",
    title: "Verified servers",
    body: "Official and notable servers earn a blue checkmark next to their name.",
  },
  {
    icon: UserRound,
    accent: "rose",
    title: "Profiles with personality",
    body: "Banners, bios, a profile song, links, interests, languages, and badges — including one for the developer.",
  },
];

const screenshots = [
  {
    src: "/landing/chat.png",
    alt: "Veyra global chat with server rail, direct messages, and the message composer",
    title: "Global chat and servers",
    body: "One familiar layout everywhere: server rail on the left, conversations next, chat in front of you.",
    glow: "from-violet-500/25 via-fuchsia-500/10 to-transparent",
    showProfilePreview: false,
  },
  {
    src: "/landing/friends.png",
    alt: "Veyra friends list showing online friends and an Active Now panel",
    title: "Friends and Active Now",
    body: "See who is around, jump into a DM, and keep your people close.",
    glow: "from-sky-500/20 via-cyan-500/10 to-transparent",
    showProfilePreview: false,
  },
  {
    src: "/landing/profile.png",
    alt: "A Veyra profile card with banner, badges, profile song, interests, languages, and links",
    title: "Rich profile cards",
    body: "Music, links, languages, interests, and badges — your profile says more than a username.",
    glow: "from-rose-500/25 via-orange-500/10 to-transparent",
    showProfilePreview: true,
  },
];

const transparencyPoints = [
  "Message text is encrypted on our servers, but it is not end-to-end encrypted. Admins can read messages when moderating or investigating reports — we say that plainly instead of hiding it.",
  "The admin dashboard shows totals, daily activity, and top-user rankings, plus tools for roles, badges, and server verification. It does not track your location live, and there is no per-click surveillance feed.",
  "Standard server logs record your IP address, approximate country, pages visited, and browser type, and your user ID when signed in. We use them for security and keeping the site healthy — never for ads.",
  "We do not sell personal data, run ads, or build advertising profiles. Analytics are aggregate counts and page performance, nothing more personal than that.",
];

const marqueeWords = [
  "Servers",
  "Channels",
  "Direct messages",
  "Group chats",
  "Polls",
  "Reactions",
  "Threads",
  "Voice notes",
  "Profile songs",
  "Roles & permissions",
  "Discover",
  "Announcements",
];

const platformCards: Array<{
  icon: LucideIcon;
  accent: IconAccent;
  tag: string;
  title: string;
  body: string;
}> = [
  {
    icon: Globe,
    accent: "sky",
    tag: "Web",
    title: "Web browser",
    body: "The full app in your browser — nothing to install, always up to date.",
  },
  {
    icon: Monitor,
    accent: "violet",
    tag: "Windows",
    title: "Windows desktop",
    body: "A native desktop shell with secure sign-in and automatic updates.",
  },
  {
    icon: Smartphone,
    accent: "emerald",
    tag: "Android",
    title: "Android",
    body: "The mobile app with push notifications for mentions and messages.",
  },
];

const stepCards: Array<{ icon: LucideIcon; accent: IconAccent; title: string; body: string }> = [
  {
    icon: UserPlus,
    accent: "sky",
    title: "Create your account",
    body: "Pick a username and email. Accept the Terms and Privacy Policy on the signup form — no card, no ads.",
  },
  {
    icon: MailCheck,
    accent: "violet",
    title: "Verify your email",
    body: "We send a confirmation link. Click it, then sign in. Your account is locked to your email from the start.",
  },
  {
    icon: MessagesSquare,
    accent: "emerald",
    title: "Say hello",
    body: "Jump into global chat, add friends by username or friend code, and make a server of your own.",
  },
];

const navLinks = [
  { href: "#features", label: "Features" },
  { href: "#screenshots", label: "Screenshots" },
  { href: "#transparency", label: "Privacy" },
];

function Backdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#070709]">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_90%_60%_at_50%_-15%,rgba(139,92,246,0.16),transparent_70%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_40%_40%_at_88%_8%,rgba(244,114,182,0.09),transparent_70%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_45%_35%_at_8%_30%,rgba(56,189,248,0.06),transparent_70%)]" />
      <div className="absolute inset-0 opacity-60 [background-image:linear-gradient(to_right,rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.035)_1px,transparent_1px)] [background-size:72px_72px] [mask-image:radial-gradient(ellipse_70%_55%_at_50%_0%,black,transparent_78%)]" />
    </div>
  );
}

function SectionIntro({
  eyebrow,
  title,
  description,
  align = "center",
}: {
  eyebrow: string;
  title: string;
  description: string;
  align?: "center" | "left";
}) {
  return (
    <div className={align === "center" ? "text-center" : ""}>
      <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 text-[11px] font-medium uppercase tracking-[0.18em] text-zinc-400">
        <span className="h-1 w-1 rounded-full bg-gradient-to-r from-rose-300 to-violet-300" />
        {eyebrow}
      </span>
      <h2
        className={cn(
          "mt-4 text-balance text-3xl font-semibold tracking-[-0.02em] text-white sm:text-4xl",
          align === "center" && "mx-auto max-w-3xl",
        )}
      >
        {title}
      </h2>
      <p
        className={cn(
          "mt-3 text-pretty leading-7 text-zinc-400",
          align === "center" ? "mx-auto max-w-2xl" : "max-w-xl",
        )}
      >
        {description}
      </p>
    </div>
  );
}

function BrowserFrame({
  src,
  alt,
  eager = false,
  onOpen,
}: {
  src: string;
  alt: string;
  eager?: boolean;
  onOpen?: () => void;
}) {
  return (
    <div className="overflow-hidden rounded-[22px] border border-white/10 bg-[#0a0a0c] shadow-[0_40px_120px_-50px_rgba(0,0,0,0.95)]">
      <div className="flex items-center gap-3 border-b border-white/[0.07] bg-white/[0.02] px-4 py-2.5">
        <div className="flex gap-1.5" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]/80" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]/80" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]/80" />
        </div>
        <div className="mx-auto flex min-w-0 items-center gap-1.5 rounded-md border border-white/[0.06] bg-black/30 px-2.5 py-1 text-[11px] text-zinc-500">
          <LockKeyhole className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />
          <span className="truncate">veyra-pink-mu.vercel.app</span>
        </div>
        <div className="w-10" aria-hidden="true" />
      </div>
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className="group relative block w-full cursor-zoom-in text-left"
          aria-label={`${alt} — click to enlarge`}
        >
          <img
            src={src}
            alt={alt}
            loading={eager ? "eager" : "lazy"}
            className="block h-auto w-full"
          />
          <span className="absolute bottom-3 right-3 flex items-center gap-1.5 rounded-full border border-white/10 bg-black/70 px-3 py-1.5 text-[11px] font-medium text-white opacity-90 backdrop-blur transition-opacity duration-200 sm:opacity-0 sm:group-hover:opacity-100">
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
            Click to zoom
          </span>
        </button>
      ) : (
        <img src={src} alt={alt} loading={eager ? "eager" : "lazy"} className="block h-auto w-full" />
      )}
    </div>
  );
}

function ScreenshotLightbox({
  images,
  index,
  onClose,
  onNavigate,
}: {
  images: typeof screenshots;
  index: number;
  onClose: () => void;
  onNavigate: (next: number) => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startX: number; startY: number; panX: number; panY: number; moved: boolean } | null>(null);
  const image = images[index];

  const clampZoom = (z: number) => Math.min(4, Math.max(1, z));
  const applyZoom = useCallback((z: number) => {
    const next = clampZoom(z);
    setZoom(next);
    if (next === 1) setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") onNavigate((index + 1) % images.length);
      if (e.key === "ArrowLeft") onNavigate((index - 1 + images.length) % images.length);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [index, images.length, onClose, onNavigate]);

  const handlePointerDown = (e: React.PointerEvent<HTMLImageElement>) => {
    dragRef.current = { startX: e.clientX, startY: e.clientY, panX: pan.x, panY: pan.y, moved: false };
    if (zoom > 1) {
      setDragging(true);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };
  const handlePointerMove = (e: React.PointerEvent<HTMLImageElement>) => {
    const drag = dragRef.current;
    if (!drag || zoom <= 1) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > 5) drag.moved = true;
    setPan({ x: drag.panX + dx, y: drag.panY + dy });
  };
  const handlePointerUp = () => {
    const drag = dragRef.current;
    setDragging(false);
    dragRef.current = null;
    if (drag && !drag.moved) applyZoom(zoom === 1 ? 2.2 : 1);
  };

  const toolBtn =
    "flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-zinc-200 backdrop-blur transition-colors hover:bg-white/[0.14] hover:text-white";

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/90 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={`${image.title} screenshot viewer`}
      onClick={onClose}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3" onClick={(e) => e.stopPropagation()}>
        <p className="min-w-0 truncate text-sm font-medium">
          {image.title}
          <span className="ml-2 rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[11px] tabular-nums text-zinc-400">
            {index + 1} / {images.length}
          </span>
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" className={toolBtn} onClick={() => applyZoom(zoom - 0.5)} aria-label="Zoom out">
            <ZoomOut className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="w-12 text-center text-sm tabular-nums text-zinc-300">{Math.round(zoom * 100)}%</span>
          <button type="button" className={toolBtn} onClick={() => applyZoom(zoom + 0.5)} aria-label="Zoom in">
            <ZoomIn className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" className={toolBtn} onClick={() => applyZoom(1)} aria-label="Reset zoom">
            <Maximize2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" className={toolBtn} onClick={onClose} aria-label="Close viewer">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        className="relative flex flex-1 items-center justify-center overflow-hidden px-4 pb-2"
        onWheel={(e) => applyZoom(zoom + (e.deltaY < 0 ? 0.25 : -0.25))}
        onClick={(e) => e.stopPropagation()}
      >
        <img
          key={image.src}
          src={image.src}
          alt={image.alt}
          draggable={false}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className={cn(
            "max-h-full max-w-full select-none rounded-xl shadow-2xl ring-1 ring-white/10",
            zoom === 1 ? "cursor-zoom-in" : dragging ? "cursor-grabbing" : "cursor-grab",
          )}
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transition: dragging ? "none" : "transform 0.2s ease-out",
          }}
        />
        <button
          type="button"
          onClick={() => onNavigate((index - 1 + images.length) % images.length)}
          className={cn(toolBtn, "absolute left-3 top-1/2 -translate-y-1/2")}
          aria-label="Previous screenshot"
        >
          <ChevronLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onNavigate((index + 1) % images.length)}
          className={cn(toolBtn, "absolute right-3 top-1/2 -translate-y-1/2")}
          aria-label="Next screenshot"
        >
          <ChevronRight className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <p className="px-4 pb-4 pt-1 text-center text-xs text-zinc-500">
        Scroll to zoom · Click image to {zoom === 1 ? "zoom in" : "reset"} · Drag to pan · ← → to browse · Esc to close
      </p>
    </div>
  );
}

export default function Landing() {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [previewData, setPreviewData] = useState<ProfilePreviewData | null>(null);
  const [previewError, setPreviewError] = useState(false);

  const loadPreview = useCallback(async () => {
    try {
      const res = await fetch(`/api/public-profile?username=${PREVIEW_USERNAME}`);
      if (!res.ok) throw new Error("unavailable");
      setPreviewData(toPreviewData((await res.json()) as Record<string, any>));
      setPreviewError(false);
    } catch {
      setPreviewError(true);
    }
  }, []);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  // While the preview is open, refresh it every minute so it stays current.
  useEffect(() => {
    if (!profileOpen) return;
    void loadPreview();
    const timer = window.setInterval(() => void loadPreview(), 60_000);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setProfileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [profileOpen, loadPreview]);

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#070709] text-zinc-100 antialiased">
      <Backdrop />

      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#070709]/75 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/" className="group flex items-center gap-2.5">
            <BrandMark className="h-9 w-9 transition-transform duration-300 group-hover:-rotate-3 group-hover:scale-105" />
            <span className="text-[17px] font-semibold tracking-tight text-white">Veyra</span>
          </Link>

          <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
            {navLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="rounded-full px-3.5 py-2 text-sm text-zinc-400 transition-colors hover:bg-white/[0.05] hover:text-white"
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full text-zinc-300 hover:bg-white/[0.06] hover:text-white md:hidden"
              onClick={() => setMenuOpen((open) => !open)}
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              aria-expanded={menuOpen}
              aria-controls="landing-mobile-nav"
            >
              {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </Button>
            <div className="hidden items-center gap-1.5 sm:flex">
              <Button
                asChild
                variant="ghost"
                size="sm"
                className="rounded-full px-3.5 text-zinc-300 hover:bg-white/[0.06] hover:text-white"
              >
                <Link to="/auth">Sign in</Link>
              </Button>
              <Button
                asChild
                size="sm"
                className="rounded-full bg-white px-4 font-semibold text-black shadow-[0_8px_24px_-12px_rgba(255,255,255,0.6)] hover:bg-zinc-100"
              >
                <Link to="/auth">Create account</Link>
              </Button>
            </div>
          </div>
        </div>

        {menuOpen && (
          <div id="landing-mobile-nav" className="border-t border-white/[0.06] bg-[#070709]/95 backdrop-blur-xl md:hidden">
            <nav className="mx-auto flex max-w-6xl flex-col gap-1 px-4 py-3" aria-label="Mobile">
              {navLinks.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMenuOpen(false)}
                  className="rounded-lg px-3 py-2.5 text-sm text-zinc-300 transition-colors hover:bg-white/[0.05] hover:text-white"
                >
                  {link.label}
                </a>
              ))}
              <div className="mt-2 flex gap-2 border-t border-white/[0.06] pt-3 sm:hidden">
                <Button asChild variant="outline" size="sm" className="flex-1 rounded-full border-white/15 bg-white/[0.04] text-white hover:bg-white/[0.08] hover:text-white">
                  <Link to="/auth">Sign in</Link>
                </Button>
                <Button asChild size="sm" className="flex-1 rounded-full bg-white font-semibold text-black hover:bg-zinc-100">
                  <Link to="/auth">Create account</Link>
                </Button>
              </div>
            </nav>
          </div>
        )}
      </header>

      <main>
        <section className="relative mx-auto max-w-6xl px-4 pb-16 pt-16 text-center sm:px-6 sm:pt-24">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-zinc-300 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.07)] backdrop-blur">
            <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-70 motion-reduce:animate-none" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" />
            </span>
            Free · Web, Windows & Android
          </span>

          <h1 className="mx-auto mt-7 max-w-4xl text-balance text-[2.6rem] font-semibold leading-[1.04] tracking-[-0.045em] text-white sm:text-6xl lg:text-7xl">
            Your people. Your servers.
            <span className="mt-2 block bg-gradient-to-r from-rose-200 via-fuchsia-200 to-violet-300 bg-clip-text text-transparent">
              One Veyra.
            </span>
          </h1>

          <p className="mx-auto mt-6 max-w-2xl text-pretty text-base leading-7 text-zinc-400 sm:text-lg sm:leading-8">
            Veyra is a real-time messaging app for friends and communities: direct messages, group chats,
            servers with channels and roles, polls, and profiles with music and personality.
          </p>

          <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Button
              asChild
              size="lg"
              className="group h-12 w-full rounded-full bg-white px-7 text-sm font-semibold text-black shadow-[0_12px_40px_-16px_rgba(255,255,255,0.55)] transition-all hover:bg-zinc-100 hover:shadow-[0_16px_50px_-18px_rgba(255,255,255,0.7)] sm:w-auto"
            >
              <Link to="/auth">
                Create free account
                <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
              </Link>
            </Button>
            <Button
              asChild
              size="lg"
              variant="outline"
              className="h-12 w-full rounded-full border-white/15 bg-white/[0.04] px-7 text-sm font-semibold text-white backdrop-blur transition-colors hover:border-white/25 hover:bg-white/[0.08] hover:text-white sm:w-auto"
            >
              <Link to="/auth">Sign in</Link>
            </Button>
          </div>

          <ul className="mt-7 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-zinc-500">
            <li className="flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5 text-emerald-400/80" aria-hidden="true" />
              Free, no ads
            </li>
            <li className="flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-sky-400/80" aria-hidden="true" />
              Email-verified accounts
            </li>
            <li className="flex items-center gap-1.5">
              <Globe className="h-3.5 w-3.5 text-violet-400/80" aria-hidden="true" />
              Web · Windows · Android
            </li>
          </ul>
          <p className="mt-3 text-xs text-zinc-600">
            Ages 13+. By creating an account you agree to our{" "}
            <Link to="/terms" className="underline decoration-white/20 underline-offset-4 transition-colors hover:text-zinc-300">
              Terms of Service
            </Link>{" "}
            and{" "}
            <Link to="/privacy" className="underline decoration-white/20 underline-offset-4 transition-colors hover:text-zinc-300">
              Privacy Policy
            </Link>
            .
          </p>

          <div className="relative mx-auto mt-14 max-w-5xl">
            <div
              aria-hidden="true"
              className="absolute -inset-x-4 -top-6 bottom-10 -z-10 rounded-[48px] bg-gradient-to-b from-violet-500/25 via-fuchsia-500/10 to-transparent blur-2xl sm:-inset-x-10"
            />
            <div className="rounded-[23px] bg-gradient-to-b from-white/20 via-white/[0.08] to-white/[0.03] p-px shadow-[0_40px_140px_-60px_rgba(139,92,246,0.55)]">
              <BrowserFrame
                src="/landing/chat.png"
                alt="Veyra global chat interface"
                eager
                onOpen={() => setLightboxIndex(0)}
              />
            </div>
          </div>
        </section>

        <section aria-label="Capabilities" className="relative border-y border-white/[0.06] bg-white/[0.015] py-4">
          <div className="relative overflow-hidden">
            <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-20 bg-gradient-to-r from-[#070709] to-transparent sm:w-32" />
            <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-20 bg-gradient-to-l from-[#070709] to-transparent sm:w-32" />
            <div className="veyra-marquee flex w-max items-center">
              {[0, 1].map((copy) => (
                <div key={copy} className="flex items-center" aria-hidden={copy === 1}>
                  {marqueeWords.map((word) => (
                    <span
                      key={`${copy}-${word}`}
                      className="flex items-center gap-7 pr-7 text-[11px] font-medium uppercase tracking-[0.28em] text-zinc-500"
                    >
                      {word}
                      <span className="h-1 w-1 rounded-full bg-zinc-700" aria-hidden="true" />
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="features" className="scroll-mt-20 border-b border-white/[0.06]">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
            <SectionIntro
              eyebrow="Features"
              title="Everything you need to run your corner of the internet"
              description="The chat features you already know, built into one fast app — no ads, no noise."
            />
            <div className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {features.map((feature) => {
                const FeatureIcon = feature.icon;
                return (
                  <article
                    key={feature.title}
                    className="group relative overflow-hidden rounded-2xl border border-white/[0.07] bg-white/[0.02] p-5 transition-all duration-300 hover:-translate-y-0.5 hover:border-white/[0.16] hover:bg-white/[0.04] hover:shadow-[0_24px_60px_-40px_rgba(0,0,0,1)]"
                  >
                    <div
                      aria-hidden="true"
                      className={cn(
                        "pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full opacity-0 blur-2xl transition-opacity duration-500 group-hover:opacity-100",
                        accentGlow[feature.accent],
                      )}
                    />
                    <IconTile icon={FeatureIcon} accent={feature.accent} />
                    <h3 className="relative mt-4 text-[15px] font-semibold tracking-tight text-white">{feature.title}</h3>
                    <p className="relative mt-1.5 text-sm leading-6 text-zinc-400">{feature.body}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section id="screenshots" className="scroll-mt-20 border-b border-white/[0.06]">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
            <SectionIntro
              eyebrow="Inside Veyra"
              title="See it in the wild"
              description="Real screenshots from the app — dark, focused, and built for conversation."
            />
            <div className="mt-14 space-y-16 sm:space-y-24">
              {screenshots.map((shot, i) => {
                const reversed = i % 2 === 1;
                return (
                  <div key={shot.title} className="grid items-center gap-8 lg:grid-cols-12 lg:gap-12">
                    <div className={cn("relative lg:col-span-7", reversed && "lg:order-2")}>
                      <div
                        aria-hidden="true"
                        className={cn(
                          "absolute -inset-4 -z-10 rounded-[36px] bg-gradient-to-br opacity-70 blur-2xl sm:-inset-6",
                          shot.glow,
                        )}
                      />
                      <div className="rounded-[23px] bg-gradient-to-b from-white/[0.16] via-white/[0.06] to-white/[0.02] p-px">
                        <BrowserFrame src={shot.src} alt={shot.alt} onOpen={() => setLightboxIndex(i)} />
                      </div>
                    </div>
                    <div className={cn("lg:col-span-5", reversed && "lg:order-1")}>
                      <span className="text-[11px] font-medium tabular-nums tracking-[0.24em] text-zinc-600">
                        0{i + 1}
                      </span>
                      <h3 className="mt-3 text-balance text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                        {shot.title}
                      </h3>
                      <p className="mt-3 text-pretty leading-7 text-zinc-400">{shot.body}</p>
                      {shot.showProfilePreview && (
                        <button
                          type="button"
                          onClick={() => setProfileOpen(true)}
                          className="group mt-7 inline-flex w-full max-w-sm items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-2 pr-4 text-left transition-all hover:border-white/20 hover:bg-white/[0.06]"
                        >
                          <Avatar className="h-11 w-11 ring-1 ring-white/15">
                            {previewData?.avatarUrl && (
                              <AvatarImage src={previewData.avatarUrl} className="object-cover" />
                            )}
                            <AvatarFallback className="bg-white text-sm font-bold text-black">S</AvatarFallback>
                          </Avatar>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-white">
                              Preview @shanbase&rsquo;s profile
                            </span>
                            <span className="block truncate text-xs text-zinc-500">
                              The developer&rsquo;s real, live profile
                            </span>
                          </span>
                          <ChevronRight
                            className="h-4 w-4 shrink-0 text-zinc-500 transition-all group-hover:translate-x-0.5 group-hover:text-white"
                            aria-hidden="true"
                          />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section id="transparency" className="scroll-mt-20 border-b border-white/[0.06]">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
            <div className="relative overflow-hidden rounded-3xl border border-white/[0.08] bg-white/[0.02]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-32 -top-32 h-80 w-80 rounded-full bg-emerald-400/10 blur-3xl"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent"
              />
              <div className="relative grid gap-10 p-6 sm:p-10 lg:grid-cols-5 lg:gap-14">
                <div className="lg:col-span-2">
                  <SectionIntro
                    align="left"
                    eyebrow="Transparency"
                    title="Straight talk: admins, analytics, and your privacy"
                    description="Veyra has an admin team, and that raises fair questions: why does an admin dashboard exist, and is anyone watching you? Here is the honest answer, without the marketing gloss."
                  />
                  <div className="mt-7 flex flex-wrap items-center gap-3">
                    <Button
                      asChild
                      variant="outline"
                      size="sm"
                      className="rounded-full border-white/15 bg-white/[0.04] text-white hover:bg-white/[0.08] hover:text-white"
                    >
                      <Link to="/privacy">
                        Privacy Policy
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </Button>
                    <Button
                      asChild
                      variant="ghost"
                      size="sm"
                      className="rounded-full text-zinc-400 hover:bg-white/[0.06] hover:text-white"
                    >
                      <Link to="/terms">Terms of Service</Link>
                    </Button>
                  </div>
                </div>
                <ul className="space-y-3 lg:col-span-3">
                  {transparencyPoints.map((point) => (
                    <li
                      key={point.slice(0, 32)}
                      className="flex gap-3 rounded-2xl border border-white/[0.06] bg-black/20 p-4 text-sm leading-6 text-zinc-300 sm:p-5"
                    >
                      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-emerald-400/20 bg-emerald-400/10 text-emerald-300">
                        <Check className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                      </span>
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section className="border-b border-white/[0.06]">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
            <SectionIntro
              eyebrow="Platforms"
              title="Everywhere you are"
              description="Same account, same conversations — pick up wherever you left off."
            />
            <div className="mx-auto mt-12 grid max-w-4xl gap-3 sm:grid-cols-3">
              {platformCards.map((platform) => {
                const PlatformIcon = platform.icon;
                return (
                  <div
                    key={platform.title}
                    className="group relative overflow-hidden rounded-2xl border border-white/[0.07] bg-white/[0.02] p-6 transition-all duration-300 hover:-translate-y-0.5 hover:border-white/[0.16] hover:bg-white/[0.04]"
                  >
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -right-12 -top-12 h-32 w-32 rounded-full bg-white/[0.06] opacity-0 blur-2xl transition-opacity duration-500 group-hover:opacity-100"
                    />
                    <IconTile icon={PlatformIcon} accent={platform.accent} size="lg" />
                    <p className="relative mt-5 text-[11px] font-medium uppercase tracking-[0.18em] text-zinc-600">
                      {platform.tag}
                    </p>
                    <h3 className="relative mt-1 font-semibold tracking-tight text-white">{platform.title}</h3>
                    <p className="relative mt-1.5 text-sm leading-6 text-zinc-400">{platform.body}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="border-b border-white/[0.06]">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
            <SectionIntro
              eyebrow="Get started"
              title="Getting started takes a minute"
              description="No card, no setup wizard — a username, an email, and you are in."
            />
            <div className="mx-auto mt-12 grid max-w-4xl gap-3 sm:grid-cols-3">
              {stepCards.map((step, i) => {
                const StepIcon = step.icon;
                return (
                  <div
                    key={step.title}
                    className="group relative overflow-hidden rounded-2xl border border-white/[0.07] bg-white/[0.02] p-6 transition-all duration-300 hover:-translate-y-0.5 hover:border-white/[0.16] hover:bg-white/[0.04]"
                  >
                    <div className="flex items-start justify-between">
                      <IconTile icon={StepIcon} accent={step.accent} />
                      <span className="text-4xl font-semibold leading-none tracking-tight text-white/[0.07] transition-colors duration-300 group-hover:text-white/[0.12]">
                        0{i + 1}
                      </span>
                    </div>
                    <h3 className="mt-5 font-semibold tracking-tight text-white">{step.title}</h3>
                    <p className="mt-1.5 text-sm leading-6 text-zinc-400">{step.body}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="relative">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
            <div className="relative overflow-hidden rounded-[32px] border border-white/10 bg-gradient-to-b from-white/[0.06] to-white/[0.01] px-6 py-14 text-center sm:px-12">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_80%_at_50%_-10%,rgba(168,85,247,0.28),transparent_70%)]"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent"
              />
              <div className="relative">
                <BrandMark className="mx-auto h-16 w-16" />
                <h2 className="mt-6 text-balance text-3xl font-semibold tracking-[-0.02em] text-white sm:text-4xl">
                  Say hello on Veyra
                </h2>
                <p className="mx-auto mt-3 max-w-xl text-pretty leading-7 text-zinc-400">
                  Create a free account, verify your email, and bring your people with you.
                </p>
                <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                  <Button
                    asChild
                    size="lg"
                    className="group h-12 w-full rounded-full bg-white px-7 text-sm font-semibold text-black shadow-[0_12px_40px_-16px_rgba(255,255,255,0.55)] hover:bg-zinc-100 sm:w-auto"
                  >
                    <Link to="/auth">
                      Create free account
                      <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
                    </Link>
                  </Button>
                  <Button
                    asChild
                    size="lg"
                    variant="outline"
                    className="h-12 w-full rounded-full border-white/15 bg-white/[0.04] px-7 text-sm font-semibold text-white hover:border-white/25 hover:bg-white/[0.08] hover:text-white sm:w-auto"
                  >
                    <Link to="/auth">Sign in</Link>
                  </Button>
                </div>
                <p className="mt-6 text-xs text-zinc-600">Ages 13+ · Free, no ads · Web, Windows, Android</p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/[0.06]">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <div className="flex flex-col gap-10 sm:flex-row sm:justify-between">
            <div className="max-w-xs">
              <Link to="/" className="flex items-center gap-2.5">
                <BrandMark className="h-8 w-8" />
                <span className="text-sm font-semibold tracking-tight text-white">Veyra</span>
              </Link>
              <p className="mt-3 text-sm leading-6 text-zinc-500">
                Real-time messaging for friends and communities. Free, on the web, Windows, and Android.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-10 sm:gap-16">
              <div>
                <h3 className="text-[11px] font-medium uppercase tracking-[0.18em] text-zinc-600">Product</h3>
                <ul className="mt-3 space-y-2.5 text-sm text-zinc-400">
                  <li>
                    <a href="#features" className="transition-colors hover:text-white">
                      Features
                    </a>
                  </li>
                  <li>
                    <a href="#screenshots" className="transition-colors hover:text-white">
                      Screenshots
                    </a>
                  </li>
                  <li>
                    <Link to="/auth" className="transition-colors hover:text-white">
                      Sign in
                    </Link>
                  </li>
                </ul>
              </div>
              <div>
                <h3 className="text-[11px] font-medium uppercase tracking-[0.18em] text-zinc-600">Legal</h3>
                <ul className="mt-3 space-y-2.5 text-sm text-zinc-400">
                  <li>
                    <Link to="/terms" className="transition-colors hover:text-white">
                      Terms of Service
                    </Link>
                  </li>
                  <li>
                    <Link to="/privacy" className="transition-colors hover:text-white">
                      Privacy Policy
                    </Link>
                  </li>
                </ul>
              </div>
            </div>
          </div>
          <div className="mt-10 flex flex-col gap-3 border-t border-white/[0.06] pt-6 text-xs text-zinc-600 sm:flex-row sm:items-center sm:justify-between">
            <span>© {new Date().getFullYear()} Veyra. All rights reserved.</span>
            <span className="flex items-center gap-2">
              <span className="h-1 w-1 rounded-full bg-zinc-700" aria-hidden="true" />
              Built for real conversations
            </span>
          </div>
        </div>
      </footer>

      {lightboxIndex !== null && (
        <ScreenshotLightbox
          key={lightboxIndex}
          images={screenshots}
          index={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onNavigate={setLightboxIndex}
        />
      )}

      {profileOpen && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto bg-black/75 backdrop-blur-sm"
          onClick={() => setProfileOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={`Preview of @${PREVIEW_USERNAME}'s profile`}
        >
          <div className="flex min-h-full items-start justify-center p-4 py-10 sm:items-center">
            <div className="w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
              <div className="mb-3 flex items-center justify-between px-1">
                <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-zinc-200">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                  Live preview
                </span>
                <button
                  type="button"
                  onClick={() => setProfileOpen(false)}
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/10 text-white transition-colors hover:bg-white/20"
                  aria-label="Close profile preview"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              {previewData ? (
                <ProfileCardPreview data={previewData} />
              ) : previewError ? (
                <div className="rounded-3xl border border-white/10 bg-zinc-950 p-8 text-center text-sm text-zinc-400">
                  Couldn&rsquo;t load the live preview right now. Please try again in a moment.
                </div>
              ) : (
                <Skeleton className="h-[430px] w-full rounded-3xl" />
              )}
              <p className="mt-4 text-center text-sm text-zinc-400">
                This is Shan&rsquo;s real profile, straight from Veyra — it updates as he edits it.
              </p>
              <div className="mt-3 text-center">
                <Button asChild className="rounded-full bg-white px-5 font-semibold text-black hover:bg-zinc-200">
                  <Link to="/auth" onClick={() => setProfileOpen(false)}>
                    Create your own profile
                  </Link>
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
