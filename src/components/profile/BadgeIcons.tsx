import type { SVGProps } from "react";

// Badge icon set — flat geometric silhouettes in `currentColor` with white
// knockout details, matching the app's badge color classes. Each badge has a
// distinct metaphor instead of star variations.

export function FoundingMemberIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" {...props}>
      {/* Crown */}
      <path
        d="M3.5 9.8 5.7 4.6l4.1 3L12 3.2l2.2 4.4 4.1-3 2.2 5.2v9.4H3.5V9.8Z"
        fill="currentColor"
      />
      <rect x="3.5" y="16.6" width="17" height="2.6" rx="1.3" fill="currentColor" />
      <circle cx="5.7" cy="4.6" r="1" fill="currentColor" />
      <circle cx="12" cy="3.2" r="1" fill="currentColor" />
      <circle cx="18.3" cy="4.6" r="1" fill="currentColor" />
    </svg>
  );
}

export function EarlySupporterIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" {...props}>
      {/* Rocket */}
      <path
        d="M7.4 13.2 5.2 18c-.4.8.2 1.6 1.1 1.6h2.6l-1.5-6.4Z"
        fill="currentColor"
      />
      <path
        d="M16.6 13.2l2.2 4.8c.4.8-.2 1.6-1.1 1.6h-2.6l1.5-6.4Z"
        fill="currentColor"
      />
      <path
        d="M12 2.6c3.4 1.9 5.4 5.7 5.4 9.9l1.9 3.6c.3.6-.2 1.2-.9 1.2H6.6c-.7 0-1.2-.6-.9-1.2l1.9-3.6c0-4.2 2-8 5.4-9.9Z"
        fill="currentColor"
      />
      <circle cx="12" cy="10.4" r="2" fill="white" opacity="0.85" />
    </svg>
  );
}

export function CommunityHelperIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" {...props}>
      {/* Heart with a plus — care plus action */}
      <path
        d="M12 20.6C6.7 16.5 3.4 13.3 3.4 9.7 3.4 7.1 5.4 5 8 5c1.7 0 3.1.9 4 2.4 0.9-1.5 2.3-2.4 4-2.4 2.6 0 4.6 2.1 4.6 4.7 0 3.6-3.3 6.8-8.6 10.9Z"
        fill="currentColor"
      />
      <path
        d="M10.8 9.6h2.4v1.9h1.9v2.4h-1.9v1.9h-2.4v-1.9H8.9v-2.4h1.9V9.6Z"
        fill="white"
        opacity="0.85"
      />
    </svg>
  );
}

export function BugHunterIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" {...props}>
      {/* Beetle — body, head, antennae, legs */}
      <path
        d="M9.6 5.4 7.2 2.8M14.4 5.4l2.4-2.6"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d="M7.9 11.6 4.4 9.9M7.5 14.6l-3.5.3M7.9 17.6l-3.1 2.1M16.1 11.6l3.5-1.7M16.5 14.6l3.5.3M16.1 17.6l3.1 2.1"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <ellipse cx="12" cy="14.4" rx="4.7" ry="6" fill="currentColor" />
      <circle cx="12" cy="7.4" r="2.7" fill="currentColor" />
      <path d="M12 9.4v9.6" stroke="white" strokeWidth="1.3" opacity="0.7" strokeLinecap="round" />
      <circle cx="12" cy="7.4" r="0.9" fill="white" opacity="0.85" />
    </svg>
  );
}

export function TopContributorIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" {...props}>
      {/* Ascending bars */}
      <rect x="4.8" y="13" width="4.2" height="7.4" rx="1.4" fill="currentColor" />
      <rect x="9.9" y="8.8" width="4.2" height="11.6" rx="1.4" fill="currentColor" />
      <rect x="15" y="4.6" width="4.2" height="15.8" rx="1.4" fill="currentColor" />
      <rect x="4.8" y="13" width="4.2" height="1.6" rx="0.8" fill="white" opacity="0.35" />
      <rect x="9.9" y="8.8" width="4.2" height="1.6" rx="0.8" fill="white" opacity="0.35" />
      <rect x="15" y="4.6" width="4.2" height="1.6" rx="0.8" fill="white" opacity="0.35" />
    </svg>
  );
}

export function DeveloperIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" {...props}>
      {/* Veyra logo mark — stencil V on a black squircle (explicit fills so
          the tile reads on any profile surface, unlike currentColor badges) */}
      <rect x="0.6" y="0.6" width="22.8" height="22.8" rx="5.4" fill="#000000" stroke="rgba(255,255,255,0.28)" strokeWidth="0.8" />
      <path d="M2.8 3.6H8.2L12 12.8l3.8-9.2h5.4L12 20.4Z" fill="#ffffff" />
      <rect x="0.6" y="11.2" width="22.8" height="2.3" fill="#000000" />
    </svg>
  );
}

export function VerifiedCreatorIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" {...props}>
      {/* Shield with check */}
      <path
        d="M12 2.6 19.4 5.4v5.6c0 4.7-3.1 8.5-7.4 10.1-4.3-1.6-7.4-5.4-7.4-10.1V5.4L12 2.6Z"
        fill="currentColor"
      />
      <path
        d="M8.2 12.3l2.5 2.5 4.9-5.4"
        stroke="white"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        opacity="0.9"
      />
    </svg>
  );
}
