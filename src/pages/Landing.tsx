import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import {
  BadgeCheck,
  BarChart3,
  Check,
  ChevronLeft,
  ChevronRight,
  Globe,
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
  Smile,
  Smartphone,
  User,
  UserPlus,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { ProfileCardPreview, type ProfilePreviewData } from "@/components/profile/ProfileCardPreview";
import { parseLanguages, parseProfileLayout, parseProfileSong } from "@/lib/chat/profileFields";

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

const features = [
  {
    icon: Server,
    title: "Servers with channels",
    body: "Build a home for your community with categories, text channels, threads, and roles.",
  },
  {
    icon: ShieldCheck,
    title: "Private channels & roles",
    body: "Lock channels down with per-role permissions, timeouts, and slowmode pacing.",
  },
  {
    icon: MessageCircle,
    title: "Direct messages",
    body: "Fast one-to-one chats with friends, replies, reactions, and read receipts.",
  },
  {
    icon: Users,
    title: "Group chats",
    body: "Conversation aliases, nicknames, and member roles for your crews.",
  },
  {
    icon: BarChart3,
    title: "Polls",
    body: "Ask the chat anything. Single or multiple choice, with automatic closing.",
  },
  {
    icon: Smile,
    title: "Reactions, replies & pins",
    body: "Emoji reactions, threaded replies, and pinned messages to keep the good stuff easy to find.",
  },
  {
    icon: Paperclip,
    title: "Media & files",
    body: "Images, videos, GIFs, music, and files up to 25 MB, compressed automatically before upload.",
  },
  {
    icon: Mic,
    title: "Voice messages",
    body: "Record and send voice clips right from the composer on any device.",
  },
  {
    icon: Globe,
    title: "Global chat & Discover",
    body: "A shared lounge for everyone, plus a Discover page for public servers you can browse and join.",
  },
  {
    icon: Megaphone,
    title: "Announcements",
    body: "An admin-posted channel for news the whole community should not miss.",
  },
  {
    icon: BadgeCheck,
    title: "Verified servers",
    body: "Official and notable servers earn a blue checkmark next to their name.",
  },
  {
    icon: User,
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
  },
  {
    src: "/landing/friends.png",
    alt: "Veyra friends list showing online friends and an Active Now panel",
    title: "Friends and Active Now",
    body: "See who is around, jump into a DM, and keep your people close.",
  },
  {
    src: "/landing/profile.png",
    alt: "A Veyra profile card with banner, badges, profile song, interests, languages, and links",
    title: "Rich profile cards",
    body: "Music, links, languages, interests, and badges — your profile says more than a username.",
  },
];

const transparencyPoints = [
  "Message text is encrypted on our servers, but it is not end-to-end encrypted. Admins can read messages when moderating or investigating reports — we say that plainly instead of hiding it.",
  "The admin dashboard shows totals, daily activity, and top-user rankings, plus tools for roles, badges, and server verification. It does not track your location live, and there is no per-click surveillance feed.",
  "Standard server logs record your IP address, approximate country, pages visited, and browser type, and your user ID when signed in. We use them for security and keeping the site healthy — never for ads.",
  "We do not sell personal data, run ads, or build advertising profiles. Analytics are aggregate counts and page performance, nothing more personal than that.",
];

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
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 shadow-2xl">
      <div className="flex items-center gap-3 border-b border-white/10 px-4 py-2.5">
        <div className="flex gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
          <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
          <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
        </div>
        <div className="mx-auto flex items-center gap-2 rounded-md bg-white/5 px-3 py-1 text-xs text-zinc-400">
          <img src="/favicon.svg" alt="" className="h-3.5 w-3.5 rounded" />
          veyra-pink-mu.vercel.app
        </div>
        <div className="w-10" />
      </div>
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className="group relative block w-full cursor-zoom-in"
          aria-label={`${alt} — click to enlarge`}
        >
          <img src={src} alt={alt} loading={eager ? "eager" : "lazy"} className="h-auto w-full" />
          <span className="absolute bottom-3 right-3 flex items-center gap-1.5 rounded-full bg-black/70 px-3 py-1.5 text-xs font-medium text-white opacity-0 transition-opacity group-hover:opacity-100">
            <ZoomIn className="h-3.5 w-3.5" />
            Click to zoom
          </span>
        </button>
      ) : (
        <img src={src} alt={alt} loading={eager ? "eager" : "lazy"} className="h-auto w-full" />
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
    "flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20";

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/92 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`${image.title} screenshot viewer`}
      onClick={onClose}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3" onClick={(e) => e.stopPropagation()}>
        <p className="min-w-0 truncate text-sm font-medium">
          {image.title}
          <span className="ml-2 text-zinc-500">{index + 1} / {images.length}</span>
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" className={toolBtn} onClick={() => applyZoom(zoom - 0.5)} aria-label="Zoom out">
            <ZoomOut className="h-4.5 w-4.5" />
          </button>
          <span className="w-12 text-center text-sm tabular-nums text-zinc-300">{Math.round(zoom * 100)}%</span>
          <button type="button" className={toolBtn} onClick={() => applyZoom(zoom + 0.5)} aria-label="Zoom in">
            <ZoomIn className="h-4.5 w-4.5" />
          </button>
          <button type="button" className={toolBtn} onClick={() => applyZoom(1)} aria-label="Reset zoom">
            <Maximize2 className="h-4 w-4" />
          </button>
          <button type="button" className={toolBtn} onClick={onClose} aria-label="Close viewer">
            <X className="h-5 w-5" />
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
          className={`max-h-full max-w-full select-none rounded-lg shadow-2xl ${
            zoom === 1 ? "cursor-zoom-in" : dragging ? "cursor-grabbing" : "cursor-grab"
          }`}
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transition: dragging ? "none" : "transform 0.2s ease-out",
          }}
        />
        <button
          type="button"
          onClick={() => onNavigate((index - 1 + images.length) % images.length)}
          className={`${toolBtn} absolute left-3 top-1/2 -translate-y-1/2`}
          aria-label="Previous screenshot"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={() => onNavigate((index + 1) % images.length)}
          className={`${toolBtn} absolute right-3 top-1/2 -translate-y-1/2`}
          aria-label="Next screenshot"
        >
          <ChevronRight className="h-5 w-5" />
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
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b border-white/10 bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
          <Link to="/" className="flex items-center gap-2.5 text-lg font-bold">
            <img src="/favicon.svg" alt="Veyra logo" className="h-9 w-9 rounded-xl" />
            Veyra
          </Link>
          <nav className="hidden items-center gap-7 text-sm text-zinc-300 md:flex">
            <a href="#features" className="transition-colors hover:text-foreground">Features</a>
            <a href="#screenshots" className="transition-colors hover:text-foreground">Screenshots</a>
            <a href="#transparency" className="transition-colors hover:text-foreground">How we handle your data</a>
          </nav>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="md:hidden"
              onClick={() => setMenuOpen((open) => !open)}
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              aria-expanded={menuOpen}
            >
              {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </Button>
            <Link to="/auth">
              <Button variant="ghost" size="sm">Sign in</Button>
            </Link>
            <Link to="/auth">
              <Button size="sm" className="bg-white text-black hover:bg-zinc-200">Create account</Button>
            </Link>
          </div>
        </div>
        {menuOpen && (
          <nav className="space-y-1 border-t border-white/10 px-4 py-3 md:hidden" aria-label="Mobile">
            {[
              ["#features", "Features"],
              ["#screenshots", "Screenshots"],
              ["#transparency", "How we handle your data"],
            ].map(([href, label]) => (
              <a
                key={href}
                href={href}
                onClick={() => setMenuOpen(false)}
                className="block rounded-md px-2 py-2 text-sm text-zinc-300 transition-colors hover:bg-white/5 hover:text-foreground"
              >
                {label}
              </a>
            ))}
          </nav>
        )}
      </header>

      <main>
        <section className="mx-auto max-w-6xl px-4 pb-16 pt-16 text-center sm:pt-24">
          <img src="/favicon.svg" alt="Veyra logo" className="mx-auto h-20 w-20 rounded-[1.4rem]" />
          <h1 className="mx-auto mt-6 max-w-3xl text-4xl font-bold leading-tight sm:text-5xl">
            Your people. Your servers. One Veyra.
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-7 text-zinc-300 sm:text-lg">
            Veyra is a real-time messaging app for friends and communities: direct messages, group chats,
            servers with channels and roles, polls, and profiles with music and personality. Free, on the
            web, Windows, and Android.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link to="/auth">
              <Button size="lg" className="bg-white text-black hover:bg-zinc-200">Create free account</Button>
            </Link>
            <Link to="/auth">
              <Button size="lg" variant="outline" className="border-white/20">Sign in</Button>
            </Link>
          </div>
          <p className="mt-4 text-xs text-zinc-500">Ages 13+. By creating an account you agree to our <Link to="/terms" className="underline underline-offset-4 hover:text-zinc-300">Terms of Service</Link> and <Link to="/privacy" className="underline underline-offset-4 hover:text-zinc-300">Privacy Policy</Link>.</p>
          <div className="mx-auto mt-12 max-w-5xl">
            <BrowserFrame src="/landing/chat.png" alt="Veyra global chat interface" eager onOpen={() => setLightboxIndex(0)} />
          </div>
        </section>

        <section id="features" className="border-t border-white/10">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <h2 className="text-center text-3xl font-bold">Everything you need to run your corner of the internet</h2>
            <p className="mx-auto mt-3 max-w-2xl text-center text-zinc-400">
              The chat features you already know, built into one fast app — no ads, no noise.
            </p>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {features.map((f) => (
                <div key={f.title} className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 transition-colors hover:border-white/25">
                  <f.icon className="h-6 w-6 text-white" />
                  <h3 className="mt-3 font-semibold">{f.title}</h3>
                  <p className="mt-1.5 text-sm leading-6 text-zinc-400">{f.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="screenshots" className="border-t border-white/10">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <h2 className="text-center text-3xl font-bold">See it in the wild</h2>
            <p className="mx-auto mt-3 max-w-2xl text-center text-zinc-400">
              Real screenshots from the app — dark, focused, and built for conversation.
            </p>
            <div className="mt-10 space-y-10">
              {screenshots.map((s, i) => (
                <div
                  key={s.title}
                  className={`grid items-center gap-6 lg:grid-cols-5 ${i % 2 === 1 ? "" : ""}`}
                >
                  <div className={`lg:col-span-3 ${i % 2 === 1 ? "lg:order-2" : ""}`}>
                    <BrowserFrame src={s.src} alt={s.alt} onOpen={() => setLightboxIndex(i)} />
                  </div>
                  <div className={`lg:col-span-2 ${i % 2 === 1 ? "lg:order-1" : ""}`}>
                    <h3 className="text-xl font-semibold">{s.title}</h3>
                    <p className="mt-2 leading-7 text-zinc-400">{s.body}</p>
                    {s.title === "Rich profile cards" && (
                      <button
                        type="button"
                        onClick={() => setProfileOpen(true)}
                        className="group mt-6 inline-flex items-center gap-3 rounded-full border border-white/15 bg-white/[0.04] py-1.5 pl-1.5 pr-4 text-sm font-medium shadow-lg transition-all hover:border-white/35 hover:bg-white/10"
                      >
                        <Avatar className="h-9 w-9 ring-2 ring-white/20">
                          {previewData?.avatarUrl && (
                            <AvatarImage src={previewData.avatarUrl} className="object-cover" />
                          )}
                          <AvatarFallback className="bg-white font-bold text-black">S</AvatarFallback>
                        </Avatar>
                        <span className="text-left leading-tight">
                          Preview @shanbase&rsquo;s profile
                          <span className="block text-xs font-normal text-zinc-400">
                            The developer&rsquo;s real, live profile
                          </span>
                        </span>
                        <ChevronRight className="h-4 w-4 text-zinc-400 transition-transform group-hover:translate-x-0.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="transparency" className="border-t border-white/10">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-6 sm:p-10">
              <h2 className="text-2xl font-bold sm:text-3xl">Straight talk: admins, analytics, and your privacy</h2>
              <p className="mt-3 max-w-3xl leading-7 text-zinc-400">
                Veyra has an admin team, and that raises fair questions: why does an admin dashboard exist,
                and is anyone watching you? Here is the honest answer, without the marketing gloss.
              </p>
              <ul className="mt-6 space-y-4">
                {transparencyPoints.map((point) => (
                  <li key={point.slice(0, 32)} className="flex gap-3 text-sm leading-6 text-zinc-300">
                    <Check className="mt-0.5 h-5 w-5 shrink-0 text-white" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-8">
                <Link to="/privacy" className="text-sm font-medium text-white underline underline-offset-4 hover:text-zinc-300">
                  Read the full Privacy Policy
                </Link>
                <span className="mx-3 text-zinc-600">·</span>
                <Link to="/terms" className="text-sm font-medium text-white underline underline-offset-4 hover:text-zinc-300">
                  Terms of Service
                </Link>
              </div>
            </div>
          </div>
        </section>

        <section className="border-t border-white/10">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <h2 className="text-center text-3xl font-bold">Everywhere you are</h2>
            <div className="mx-auto mt-10 grid max-w-4xl gap-4 sm:grid-cols-3">
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-center">
                <Globe className="mx-auto h-7 w-7" />
                <h3 className="mt-3 font-semibold">Web browser</h3>
                <p className="mt-1.5 text-sm leading-6 text-zinc-400">The full app at veyra-pink-mu.vercel.app — nothing to install.</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-center">
                <Monitor className="mx-auto h-7 w-7" />
                <h3 className="mt-3 font-semibold">Windows desktop</h3>
                <p className="mt-1.5 text-sm leading-6 text-zinc-400">A native desktop shell with secure sign-in and automatic updates.</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-center">
                <Smartphone className="mx-auto h-7 w-7" />
                <h3 className="mt-3 font-semibold">Android</h3>
                <p className="mt-1.5 text-sm leading-6 text-zinc-400">The mobile app with push notifications for mentions and messages.</p>
              </div>
            </div>
          </div>
        </section>

        <section className="border-t border-white/10">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <h2 className="text-center text-3xl font-bold">Getting started takes a minute</h2>
            <div className="mx-auto mt-10 grid max-w-4xl gap-4 sm:grid-cols-3">
              {[
                {
                  icon: UserPlus,
                  title: "Create your account",
                  body: "Pick a username and email. Accept the Terms and Privacy Policy on the signup form — no card, no ads.",
                },
                {
                  icon: MailCheck,
                  title: "Verify your email",
                  body: "We send a confirmation link. Click it, then sign in. Your account is locked to your email from the start.",
                },
                {
                  icon: MessagesSquare,
                  title: "Say hello",
                  body: "Jump into global chat, add friends by username or friend code, and make a server of your own.",
                },
              ].map((step, i) => (
                <div key={step.title} className="relative rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-center">
                  <span className="absolute right-4 top-4 flex h-7 w-7 items-center justify-center rounded-full bg-white text-sm font-bold text-black">
                    {i + 1}
                  </span>
                  <step.icon className="mx-auto h-7 w-7" />
                  <h3 className="mt-3 font-semibold">{step.title}</h3>
                  <p className="mt-1.5 text-sm leading-6 text-zinc-400">{step.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="border-t border-white/10">
          <div className="mx-auto max-w-6xl px-4 py-20 text-center">
            <img src="/favicon.svg" alt="Veyra logo" className="mx-auto h-16 w-16 rounded-2xl" />
            <h2 className="mt-5 text-3xl font-bold">Say hello on Veyra</h2>
            <p className="mx-auto mt-3 max-w-xl text-zinc-400">
              Create a free account, verify your email, and bring your people with you.
            </p>
            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <Link to="/auth">
                <Button size="lg" className="bg-white text-black hover:bg-zinc-200">Create free account</Button>
              </Link>
              <Link to="/auth">
                <Button size="lg" variant="outline" className="border-white/20">Sign in</Button>
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-sm text-zinc-400">
          <span className="flex items-center gap-2">
            <img src="/favicon.svg" alt="" className="h-6 w-6 rounded-md" />
            © 2026 Veyra
          </span>
          <nav className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <Link to="/terms" className="transition-colors hover:text-foreground">Terms of Service</Link>
            <Link to="/privacy" className="transition-colors hover:text-foreground">Privacy Policy</Link>
            <a href="#features" className="transition-colors hover:text-foreground">Features</a>
            <Link to="/auth" className="transition-colors hover:text-foreground">Sign in</Link>
          </nav>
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
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  Live preview
                </span>
                <button
                  type="button"
                  onClick={() => setProfileOpen(false)}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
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
                <Link to="/auth" onClick={() => setProfileOpen(false)}>
                  <Button className="bg-white text-black hover:bg-zinc-200">Create your own profile</Button>
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
