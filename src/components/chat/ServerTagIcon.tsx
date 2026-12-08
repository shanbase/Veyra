import type { ReactNode } from "react";

/**
 * Hand-drawn tag badge icons (24×24, stroke=currentColor so the tag color
 * tints them). Keys are stored in servers.tag_badge — short strings fit the
 * column and stay stable across renames.
 */
const ICONS: Record<string, ReactNode> = {
  leaf: (
    <>
      <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z" />
      <path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" />
    </>
  ),
  sword: (
    <>
      <path d="M14.5 17.5 3 6V3h3l11.5 11.5" />
      <path d="m13 19 6-6" />
      <path d="m16 16 4 4" />
      <path d="m19 21 2-2" />
    </>
  ),
  heart: (
    <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
  ),
  flame: (
    <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
  ),
  droplet: (
    <path d="M12 3s6 6.3 6 10.2A6 6 0 0 1 6 13.2C6 9.3 12 3 12 3Z" />
  ),
  skull: (
    <>
      <path d="M12 3a8 8 0 0 0-8 8c0 3 1.5 5 4 6v3h8v-3c2.5-1 4-3 4-6a8 8 0 0 0-8-8Z" />
      <circle cx="9" cy="13" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="15" cy="13" r="1.3" fill="currentColor" stroke="none" />
      <path d="M10.5 20v-2.5M13.5 20v-2.5" />
    </>
  ),
  moon: (
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
  ),
  bolt: (
    <path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z" />
  ),
  mushroom: (
    <>
      <path d="M4 11.5C4 7 7.6 3.5 12 3.5s8 3.5 8 8Z" />
      <path d="M9.7 11.5V17a2.3 2.3 0 0 0 4.6 0v-5.5" />
      <path d="M6.5 20.5h11" />
      <circle cx="9" cy="8" r="0.6" fill="currentColor" stroke="none" />
      <circle cx="15" cy="7" r="0.6" fill="currentColor" stroke="none" />
    </>
  ),
  sparkle: (
    <path d="M12 2.5 14 10l7.5 2L14 14l-2 7.5L10 14 2.5 12 10 10Z" />
  ),
  gem: (
    <>
      <path d="M6 3h12l4 6-10 12L2 9Z" />
      <path d="M2 9h20" />
      <path d="m12 21-4-12 2.5-6h3L16 9l-4 12" />
    </>
  ),
  crown: (
    <>
      <path d="M3 8.5 7.5 12 12 5l4.5 7L21 8.5l-1.4 8.5H4.4L3 8.5Z" />
      <circle cx="3" cy="6.5" r="1" />
      <circle cx="12" cy="3.5" r="1" />
      <circle cx="21" cy="6.5" r="1" />
      <path d="M5 20.5h14" />
    </>
  ),
};

export const SERVER_TAG_ICON_KEYS = Object.keys(ICONS);

export function isKnownTagIcon(icon: unknown): icon is string {
  return typeof icon === "string" && icon in ICONS;
}

export function ServerTagIcon({ icon, className }: { icon: string; className?: string }) {
  const paths = ICONS[icon];
  if (!paths) return null;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {paths}
    </svg>
  );
}
