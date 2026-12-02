import { Sparkles, Heart, Shield, Bug, Star, BadgeCheck, Gem } from "lucide-react";

export type BadgeIcon = typeof Sparkles;

export interface BadgeDef {
  id: string;
  icon: BadgeIcon;
  description: string;
  className: string;
  /** When true, badge is automatically granted based on profile data (no admin grant needed). */
  auto?: boolean;
}

export const BADGES: BadgeDef[] = [
  {
    id: "founding_member",
    icon: Gem,
    description: "Founding Member — one of the first 100 users to join Veyra",
    className: "text-amber-500",
    auto: true,
  },
  {
    id: "early_supporter",
    icon: Star,
    description: "Early Supporter — signed up before December 1, 2026",
    className: "text-sky-500",
    auto: true,
  },
  {
    id: "community_helper",
    icon: Heart,
    description: "Community Helper — helps others in the community",
    className: "text-rose-500",
  },
  {
    id: "bug_hunter",
    icon: Bug,
    description: "Bug Hunter — reports and helps fix bugs",
    className: "text-orange-500",
  },
  {
    id: "top_contributor",
    icon: Sparkles,
    description: "Top Contributor — consistently contributes to the app",
    className: "text-violet-500",
  },
  {
    id: "verified_creator",
    icon: BadgeCheck,
    description: "Verified Creator — official content creator",
    className: "text-emerald-500",
  },
];

export function getBadge(id: string): BadgeDef | undefined {
  return BADGES.find((b) => b.id === id);
}

export function resolveProfileBadges(badgesJson: unknown, profileCreatedAt: string | null): BadgeDef[] {
  const resolved: BadgeDef[] = [];

  // Auto badges based on profile data
  if (profileCreatedAt) {
    const signupDate = new Date(profileCreatedAt);
    const cutoff = new Date("2026-12-01T00:00:00Z");
    if (signupDate < cutoff) {
      resolved.push(getBadge("early_supporter")!);
    }
  }

  // Manual badges from JSON
  if (badgesJson) {
    let badgeIds: string[] = [];
    if (typeof badgesJson === "string") {
      try { badgeIds = JSON.parse(badgesJson); } catch { badgeIds = []; }
    } else if (Array.isArray(badgesJson)) {
      badgeIds = badgesJson;
    }
    for (const id of badgeIds) {
      const badge = getBadge(id);
      if (badge && !resolved.find((b) => b.id === badge.id)) {
        resolved.push(badge);
      }
    }
  }

  return resolved;
}
