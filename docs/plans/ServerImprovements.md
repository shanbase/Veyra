# ServerImprovements — Discord-parity pass on Veyra Servers

Goal: make the server experience feel like Discord — member list rail, channel
management inside Server Settings, lightweight typing text, cleaner invites,
fixed name overflow, and CORS-free uploads.

## Current state (deep analysis)

### Layout
- `src/components/chat/ChatLayout.tsx` — desktop: `[ServerRail 72px][sidebar 240px][chat flex-1]`.
  No right-hand column exists; server channels render `ChatView` with
  `conversationId={channelId}` and **no `channel` prop** → `channel` defaults to
  `"dm"`, so server channels ride the DM code path (`isDM=true`,
  `usePresence(conversationIdProp)` already subscribes `presence:<convId>`).
- Mobile: single-pane — rail+sidebar on `/s/:id`, ChatView on `?ch=`.

### Typing
- `src/hooks/usePresence.ts` — per-conversation presence+typing on
  `presence:<conversationId>` (WS transport preferred, Supabase fallback).
  `setTyping` no-ops when `conversationId` is null → **global chat has no
  typing at all** (`channel="global"` passes `conversationIdProp=null`).
  Server channels DO get typing transport for free (they pass a real
  conversation id) but nothing renders it: `ChatHeader` only shows typing in
  the DM/group branches, not the `isServerChannel` branch (subtitle is just
  `channelTopic || "N members"`).
- `ChatHeader.tsx` already has a "several typing..." pattern for groups
  (lines ~118-128) and `typing...` for DMs — reuse the same visual language.

### Members
- `get_server` RPC returns `members[]` (username, display_name, avatar_url,
  nickname, role_ids, joined_at) and `roles[]`. Nothing renders them as a
  list today — `ServerSettingsDialog` shows only the first 12 as chips.
- Presence: `useGlobalPresence()` gives online user ids app-wide; member
  online dots can reuse it.

### Channel management
- `ServerSidebar.tsx` renders "Create Channel" / "Create Category" inline
  buttons at the bottom of the channel list (Discord keeps these inside
  Server Settings → Channels).
- Channel ⋯ menu already has Rename / Permissions / Delete.

### Invites
- `InviteDialog.tsx` exposes Max uses + Expires-in-hours inputs; RPC
  `create_server_invite` accepts `max_uses`/`expires_in_hours`. User wants
  these hidden — always 30-day expiry, unlimited uses.

### Name overflow
- `FriendsList.tsx` DM/group rows already use `truncate` + `min-w-0`.
- **`ServerSettingsDialog.tsx` member chips have NO truncation** — a long
  `display_name` stretches the chip past the dialog (`inline-flex` span with
  avatar + raw name). Same risk in any future member list.
- `ChatHeader` channel branch subtitle uses `truncate` already.

### Upload CORS
- `uploadChatMedia.ts` does `POST /api/storage/chat-upload` (same-origin API)
  → gets `{ mode:"bucket", uploadUrl }` → browser `PUT`s **directly** to
  `BUCKET_API_URL` (`t-ftnhqyqv.go.altare.global`). That cross-origin PUT
  triggers preflight; the flaky bucket edge sometimes drops/omits CORS
  headers → "frequent CORS errors", retries occasionally succeed.
- Server-side `express.json({limit:'1mb'})` runs before all routes, so a
  byte-proxy route needs a path-scoped `express.raw` mounted **before** it.

### Permissions / ownership
- `OWNER_PERMISSIONS` (all bits) already bypasses role checks in
  `computeServerPermissions`/`computeChannelPermissions` — owner always
  manages everything; roles grant *members* powers. No change needed;
  document it.

## Plan

### 1. Server Settings absorbs channel management (Discord parity)
- Remove "Create Channel" / "Create Category" buttons from `ServerSidebar`.
- Add a **Channels** section to `ServerSettingsDialog`: list categories +
  channels (from `listServerChannels`), inline create-channel (with category
  picker) and create-category inputs, gated by `MANAGE_CHANNELS`.
- Keep sidebar ⋯ menu (Rename / Permissions / Delete) as-is.

### 2. Members panel (right rail)
- New `src/components/chat/ServerMembersPanel.tsx`:
  - Fetches `getServer(serverId)` (already cached pattern via ServerSidebar —
    consider lifting detail fetch or accept a second call; it's one RPC).
  - Groups members by hoisted roles (role color dot + name), then
    "Online" / others; online dot via `useGlobalPresence().onlineUsers`.
  - Member row: avatar, nickname/display name (truncate), role chips,
    click → `UserProfileDialog` (reuse existing profile dialog if easily
    mountable, else omit click-through v1).
  - Search/filter input (Discord has one) — client-side filter.
- `ChatLayout.tsx`: when `active === "server"` and `!isMobile`, render
  `<ServerMembersPanel serverId>` as a third column (~240px) beside the
  chat pane. Mobile unchanged (Discord mobile uses a sheet — skip v1 or
  reuse existing members dialog later).

### 3. Typing indicator — "names typing…" style
- `usePresence`: add optional channel-name override so non-DM panes can
  subscribe. Server channels already work via `conversationIdProp`.
  For **global chat**, subscribe to a synthetic presence channel
  `presence:global` (typing broadcast only; presence sync unused).
  Skip announcements (admin-posting only).
- Name resolution: `typingUsers` is `Set<userId>`. ChatView resolves names
  via a small profile lookup — for server channels reuse the members list;
  for global, batch `profiles` select `.in("id", ids)` (profiles select is
  already allowed) cached in a ref/state map.
- `ChatHeader` `isServerChannel` branch + global branch: subtitle shows
  - 1 typer: `"<name> is typing…"`
  - 2: `"A and B are typing…"`
  - 3+: `"N people are typing…"`
  in `text-primary animate-pulse` (same as group DM styling). Falls back to
  topic/member-count when nobody types.
- Composer already calls `setTyping` on input — verify it fires for
  `channel="global"` once presence accepts the synthetic id.

### 4. Invite dialog simplification
- Remove Max uses + Expires inputs; `createServerInvite` always sends
  `expires_in_hours: 720` (30 days), `max_uses` unset.
- Keep channel picker + active-invite list (show "30-day link" caption).

### 5. Long-name overflow fixes
- `ServerSettingsDialog` member chips: add `max-w-[140px] truncate` on name.
- New members panel: all names `truncate` inside `min-w-0` flex rows.
- Audit `ChatHeader`/group member chips while in there.

### 6. CORS-free upload fallback
- New route `POST /api/storage/chat-upload-proxy`:
  - Path-scoped `express.raw({ type: () => true, limit: '30mb' })` mounted
    BEFORE `express.json` in `app.mjs`.
  - Auth + same bucket/path/contentType/size validation as `chat-upload`,
    rate-limited (`chat-upload-proxy:<uid>`, ~60/min).
  - Server-side: presign PUT via `bucketPresignUpload`, then `fetch(put,
    {method:'PUT', body:req.body})` — no browser CORS involved.
  - Response: `{ publicUrl }`.
- `uploadChatMedia.ts`: wrap the direct `fetch(uploadUrl)` — on `TypeError`
  (network/CORS) retry once through the proxy endpoint with the raw bytes.
  Keeps fast path, kills the CORS errors.

### 7. Discord-polish extras (small)
- Server header dropdown: add "Invite People" already there; add
  "Server Boosts"-style decorative bar? Skip — keep scope tight.
- Channel header shows member count for channels (already does via
  `groupMembers.length` — verify it reflects server members, not channel
  conversation_members; conversation_members == allowed viewers so it's
  correct).

## Files touched
- `src/components/chat/ServerSidebar.tsx` — remove create buttons
- `src/components/chat/dialogs/ServerSettingsDialog.tsx` — Channels section,
  chip truncation
- `src/components/chat/dialogs/InviteDialog.tsx` — drop options, 30-day default
- `src/components/chat/ServerMembersPanel.tsx` — NEW
- `src/components/chat/ChatLayout.tsx` — right rail mount
- `src/components/chat/ChatHeader.tsx` — typing text in channel/global branches
- `src/components/chat/ChatView.tsx` — typing name resolution, pass names to
  header, global presence channel
- `src/hooks/usePresence.ts` — synthetic channel support for global
- `server/core/app.mjs` — raw body parser + proxy route
- `src/lib/media/uploadChatMedia.ts` — proxy fallback
- `docs/plans/ServerImprovements.md` — this file

## Verification
- `npm run lint`, `npm test`, `npm run build`, `tsc --noEmit`
- Manual: create channel/category from settings; members panel shows
  online dots + role groups; type in global + a server channel → names
  appear; upload an image with devtools offline-throttle to confirm proxy
  fallback; long display name truncates in settings chips.
