# Veyra Releases

GitHub Releases are the public update source for the Windows desktop and Android apps. A release is created by pushing a semantic version tag in the form `vMAJOR.MINOR.PATCH`, for example `v1.2.0`. The release workflow builds both apps, attaches their installers, generates `latest.json`, and publishes the release. Pull request and branch builds do not publish releases.

Both apps are web shells around the deployed site, so `latest.json` carries a `min_app_version` field (sourced from `minAppVersion` in `package.json`): apps only prompt for a native update when the installed shell is older than that floor. Bump `minAppVersion` only when the native shell itself changes (plugins, permissions, updater, failover) — website-only releases do not require an app update.

## Veyra 1.3.9

Fixes the remaining closed-app incoming-call crash (ForegroundServiceDidNotStartInTime, captured on-device via the 1.3.8 crash logger): the incoming-call service now posts a bare foreground notification as its very first action on start, satisfying Android's startForeground deadline before any other work; the Telecom invite and phone-account registration moved off the main thread so their binder latency can't delay it; the emergency path uses the typed mediaPlayback overload (the untyped one throws on Android 14+); and the stray dismiss-intent backstop that created a racing service instance is removed.

`minAppVersion` is bumped to 1.3.9 because the native shell changed.

### Downloads (once published)

- Windows: `Veyra1.3.9.exe`
- Android: `AndroidVeyra1.3.9.apk`
- Update metadata: `latest.json`

## Veyra 1.3.8

Diagnostics release for the remaining closed-app incoming-call crash ("Veyra has stopped" when calling an account with the app fully closed, reported on 1.3.7): the app now captures its own native crash stack trace on-device and shows a copyable report on next launch, so the exact failing frame can be identified and fixed directly. The avatar fetch thread is also fully Throwable-guarded.

`minAppVersion` is bumped to 1.3.8 because the native shell changed (crash logger + bridge method).

### Downloads (once published)

- Windows: `Veyra1.3.8.exe`
- Android: `AndroidVeyra1.3.8.apk`
- Update metadata: `latest.json`

## Veyra 1.3.7

Messenger-style calls: the in-call screen is rebuilt around full-screen remote video with floating circular controls (the old Discord-style layout is gone), accepting a call from the background now actually brings the app forward, and the remaining cold-start crash paths in the native ring layer are armored so failures degrade instead of showing "Veyra has stopped".

### What changed

- **Messenger call UI:** remote video fills the screen with your own video as a small PiP in the top-right; controls are floating 56px circles centered at the bottom (mute/camera state shown by fill, camera flip on mobile, screen share, and a large red end-call button); name and timer float at the top with a minimize button. Camera-off and waiting states center a large circular avatar over a blurred copy of the photo. Group calls use a full-height grid with the same floating chrome. The native lock-screen call screen gets circular Accept/Decline buttons and the caller photo.
- **Accept brings the app forward:** notification Answer/Decline now route through the native call activity (system-mediated launch) which accepts and then opens the app from the foreground — background `startActivity` is silently blocked on Android 10+, which previously stranded users on the home screen after accepting.
- **Crash hardening:** the incoming-call service's start processing is fully catch-guarded with a bare-notification emergency path, and the FCM handler, Telecom connection creation, and call activity log and degrade instead of crashing the process.

`minAppVersion` is bumped to 1.3.7 because the native shell changed.

### Downloads (once published)

- Windows: `Veyra1.3.7.exe`
- Android: `AndroidVeyra1.3.7.apk`
- Update metadata: `latest.json`

## Veyra 1.3.6

Urgent follow-up to 1.3.5: calling an Android account with the app fully closed crashed with "Veyra has stopped" instead of ringing. The stale-call guard introduced in 1.3.5 could stop the foreground service before it called `startForeground()`, which Android treats as a fatal crash, and a stray dismiss intent could clear the new call's pending state so both ring surfaces bailed. Both are fixed, and every native ring entry point (FCM handler, incoming-call service, Telecom connection creation, call activity) is now crash-armored so a failure degrades to the fallback surface instead of taking the app down.

`minAppVersion` is bumped to 1.3.6 because the native shell changed.

### Downloads (once published)

- Windows: `Veyra1.3.6.exe`
- Android: `AndroidVeyra1.3.6.apk`
- Update metadata: `latest.json`

## Veyra 1.3.5

The follow-up calling release: 1.3.4's Telecom incoming calls could ring invisibly on some phones and kept vibrating after answer/decline. This release fixes the native incoming-call experience end to end — guaranteed Answer/Decline UI, a ring that actually stops, caller photos on the native call screen — plus 1:1 hangup that ends the call for both sides, profile photos on camera-off call tiles, and a security-hardening pass on the call endpoints.

### Android incoming calls

- **Answer/Decline always reachable:** every invite now presents both surfaces — our own full-screen native call screen (CallStyle notification + full-screen intent) and the Telecom connection — instead of 1.3.4's Telecom-only path, which on many OEM dialers rang with no UI anywhere. The Telecom phone account also registers the tel scheme, address, and video capability several dialers require to present the call at all.
- **Vibration stops when the call settles:** exactly one component owns the ringtone/vibration per call, and every answer, decline, expiry, remote update, and in-app hangup now stops both — previously the Telecom disconnect path never stopped the repeating vibration, so phones kept buzzing after decline and even after accepting.
- **No resurrected rings:** async Telecom binds and service starts for a call already answered or declined elsewhere now disconnect silently instead of ringing again.
- **Caller photo:** the native call screen and notification show the caller's profile picture (fetched safely off the main thread: https-only, size-capped, sampled decode), with the initial-letter fallback.
- **Android 14+ full-screen grant:** sideloaded apps are denied full-screen call presentation by default; Veyra now detects this once and nudges you to enable full-screen calls in system settings so the call screen can cover the lock screen.

### Call behavior & tiles

- **1:1 hangup ends the call for both:** hanging up a direct call now ends the session server-side, so the other person disconnects automatically instead of sitting alone in the call. Group calls are unchanged — leaving just removes you.
- **Profile photos when camera is off:** call tiles (grid, self-view, minimized card) and the waiting screen show the participant's profile photo, carried in the LiveKit token metadata, falling back to initials. A tile is never blank.

### Security hardening

- LiveKit webhook JWTs now enforce expiry (replay guard), and call action tokens, the webhook signature, and the cron/queue secret gates use constant-time comparisons.

`minAppVersion` is bumped to 1.3.5 because the native shell changed (incoming-call presentation, ring ownership, new bridge methods) — existing installs are prompted to update.

### Downloads (once published)

- Windows: `Veyra1.3.5.exe`
- Android: `AndroidVeyra1.3.5.apk`
- Update metadata: `latest.json`

## Veyra 1.3.4

The calling fix release: incoming calls on Android now use the same mechanism as Messenger and WhatsApp — a self-managed Telecom `ConnectionService` — so the system itself shows the real native incoming-call screen with Answer/Decline over the lock screen, on top of other apps, with the app fully closed. The previous CallStyle notification + full-screen intent path is kept as the fallback for devices where Telecom refuses the call.

### Native calling via Telecom (new)

- **System call UI:** `VeyraConnectionService` registers a self-managed phone account and hands each FCM call invite to `TelecomManager.addNewIncomingCall`. Android then owns the incoming-call presentation — ringtone card, Answer/Reject, lock-screen display — exactly like WhatsApp, with no `USE_FULL_SCREEN_INTENT` dependency (which Android 14+ restricts for non-calling apps).
- **Native answer/reject:** system Answer posts the accept to `/api/calls/native-action` with the per-call HMAC token, persists the accepted call, and launches Veyra straight into the call. System Reject declines without opening the app. Ring timeout and caller-cancel disconnect the Telecom connection so no stale call UI remains.
- **Lifecycle cleanup:** every path that ends a ring — remote decline/cancel, expiry, hang-up in the app, cross-device sync — now also disconnects the Telecom connection, so the system call card can't outlive the actual call.
- **Graceful degradation:** Telecom is only used on Android 10+; if the phone account can't be registered or Telecom refuses the invite (`onCreateIncomingConnectionFailed`), the previous CallStyle notification + full-screen intent ring takes over. Foreground behavior is unchanged — React still owns the incoming-call UX while the app is open.
- **Race fix:** `/api/calls/start` now awaits the realtime broadcast and FCM sends before responding (and fans FCM out in parallel), so rings actually leave the server instead of being frozen mid-flight on serverless — this was the cause of calls only "appearing" after opening the app, plus much of the perceived delay.

`minAppVersion` is bumped to 1.3.4 because the native shell changed (new Telecom service, phone-account registration, manifest declarations).

### Downloads (once published)

- Windows: `Veyra1.3.4.exe`
- Android: `AndroidVeyra1.3.4.apk`
- Update metadata: `latest.json`

## Veyra 1.3.3

The native-calls release: incoming calls now arrive as a real Android calling experience — full-screen Accept/Decline over the lock screen, even with Veyra swiped away — plus a server-authoritative call lifecycle, persistent call history with missed calls, synchronized hang-up across every device, and working mobile camera permissions and switching.

### Native Android incoming calls (new)

- **True closed-app ringing:** call invites are now data-only, high-priority FCM messages handled by a dedicated native `FirebaseMessagingService` — no WebView, React, or WebSocket required. The app posts a `Notification.CallStyle` incoming-call notification with native Accept and Decline actions, looping ringtone, vibration, and a full-screen intent into a native call screen that appears over the lock screen where Android permits.
- **Accept opens straight into the call:** the native layer records acceptance with a short-lived HMAC token (`POST /api/calls/native-action` — no session needed), persists the pending call, and hands it to the app on cold start; CallProvider resumes the LiveKit room automatically. Decline works entirely without opening Veyra.
- **Call-state pushes:** every call transition (answered, declined, cancelled, missed, ended) sends a `veyra_call_update` data message so native rings and the ongoing-call notification stop even if the app never opened. Stale rings die with a 45-second FCM TTL plus a local ring timeout.
- **Ongoing-call notification:** while a call is live, Android shows a persistent low-importance "Ongoing call" notification that returns you to the call — cleared the moment the call ends.

### Call lifecycle & synchronization

- **Backend-authoritative calls:** new `call_sessions`, `call_participants`, and `call_history` tables. The server owns ring → active → ended/declined/missed/cancelled transitions; every change fans out over realtime so web, desktop, and all of a user's devices agree — hanging up on mobile now ends the call on PC instead of leaving it stuck.
- **LiveKit webhook sync:** `POST /api/calls/webhook` reconciles session state with real media presence, so crashed or killed clients still end calls for everyone; the last participant leaving finalizes the call.
- **Idempotent transitions:** simultaneous accept/decline, duplicate signals, retries, and multi-device joins all converge to one state; one live call per conversation is enforced.

### Call history & missed calls

- **Persistent call log:** every call writes a `call_history` row (incoming, outgoing, missed, declined, cancelled, completed — with video flag, timestamps, and duration). Open chats render call entries inline in the message timeline, and `call_history` changes stream in live.
- **Missed-call indicators:** the conversation list shows a red missed-call marker per conversation, fed by `GET /api/calls/recents`.

### Camera, microphone & call UX

- **Android permissions fixed:** CAMERA and RECORD_AUDIO are declared and requested at runtime through a new `VeyraCallBridge` Capacitor plugin — scoped so voice calls only ask for the microphone. Denied/permanently-denied states surface as readable call errors.
- **Camera switching:** a switch-camera control cycles front/rear cameras via LiveKit's active-device API on mobile and desktop, in both the full call view and the minimized card.
- **Ongoing-call card:** the minimized card keeps its live duration, controls, and reconnecting state; the native ongoing-call notification mirrors it on Android.

`minAppVersion` is bumped to 1.3.3 because the native shells changed (new FCM service, call permissions, bridge plugin, manifest entries) — existing installs are prompted to update.

### Downloads (once published)

- Windows: `Veyra1.3.3.exe`
- Android: `AndroidVeyra1.3.3.apk`
- Update metadata: `latest.json`

## Veyra 1.3.2

The calls release: real-time voice and video calling arrives — direct calls, group calls, and Discord-style voice channels, powered by a self-hosted LiveKit SFU, with a rebuilt call experience (full-screen incoming-call screen, a persistent minimized call card, and hardened mobile camera support).

### Voice & video calls (new)

- **Direct, group, and voice-channel calls:** start a 1:1 call from any DM header, a group call from a group chat (multi-person grid), or join a server voice channel by clicking it. The token endpoint validates membership/permissions server-side and hands clients a LiveKit URL + TURN config compiled from server env — call secrets never reach the browser. Voice channels are a new channel type (create via Create Channel → Voice channel) with live occupant lists driven by a signed LiveKit webhook.
- **Discord-style call screen:** dark stage with speaking rings, self-view PiP, screen-share stage with participant filmstrip, floating glass control pill, pulsing waiting hero, reconnecting banner, and an error screen with retry.
- **Minimized call card:** minimize the call or navigate to another chat/server and a floating card stays on screen — live video thumb, call timer, mic/camera toggles, expand and hang-up. Returning to the call's conversation reopens the full view.
- **Full-screen incoming-call screen:** caller's avatar and name with pulse rings, big Answer/Decline buttons, ringtone and vibration. Starting a call now rings the other members' devices via FCM, so tapping the push opens the app straight into the incoming screen — even with the app closed.
- **Reliability pass:** mic/camera/screen toggles are serialized (no more "Cancelled publication" crashes), phones publish a lighter 640×360@15 camera profile, mics get echo/noise processing, and permission-denied or camera-busy failures say so in plain English instead of failing silently.

### Fixes

- **Mobile camera works now:** the Android shell was missing the CAMERA permission entirely, so turning camera on in a call always failed. Declared (plus Bluetooth audio routing) in the manifest; desktop gained matching Electron media permission handlers.
- **HTTPS signaling hardening:** the token endpoint now prefers `LIVEKIT_WSS_URL` (tunnel/domain) over a raw `ws://` address, so browsers never block call signaling as mixed content.

`minAppVersion` is bumped to 1.3.2 because the native shells changed (Android permissions, Electron permission handlers) — existing installs are prompted to update.

### Downloads (once published)

- Windows: `Veyra1.3.2.exe`
- Android: `AndroidVeyra1.3.2.apk`
- Update metadata: `latest.json`

## Veyra 1.3.1

A polish-and-trust release: a brand-new logo and app icons, a public landing page with honest Terms and Privacy pages, a rebuilt Settings with real account management (change email, disable, delete), a repaired admin dashboard with verified servers, and fixes for profile staleness, the friends list, and chained-message hover behavior.

### New logo & icons

- **New Veyra mark:** a bold stencil-cut "V" in white on black, drawn from a single master (`resources/veyra-logo.svg`) and generated into the favicon (SVG + multi-size ICO), PWA icons, apple-touch icon, Windows installer icon, and Android launcher/round/foreground icons. `minAppVersion` is bumped to 1.3.1 so existing installs are prompted to pick up the refreshed native icons.

### Landing page, Terms & Privacy

- **Public landing page** at `/` for signed-out visitors: feature grid, full-size screenshots with a click-to-zoom lightbox (wheel zoom, drag to pan, keyboard browsing), platform cards, and get-started steps. Signed-in users still land straight in chat.
- **Terms of Service (`/terms`) and Privacy Policy (`/privacy`)**, with sticky contents navigation and short-version summaries. The Privacy Policy is deliberately blunt about admin powers: what the dashboard shows (aggregate analytics, member/role/badge management, audit log), what admins can do (read messages for moderation — encryption is server-side at rest, not end-to-end — delete messages, change roles/badges, verify servers), and what it does not do (no live location tracking or per-user activity replay). Visit logging (IP, country, page, browser) is disclosed as-is.
- **Signup now requires agreeing** to the Terms and Privacy Policy (checkbox with linked documents; Sign Up stays disabled until accepted).
- **Live profile preview:** the landing page's profile showcase links to a real, current snapshot of the developer's profile (`/api/public-profile`, allowlist-gated so only designated profiles are ever public), refreshed every minute while open.

### Settings & account management

- **New Account section:** change email (confirmation goes to the new address before the switch; all sessions revoked), disable account (signing back in reactivates), and permanently delete account (password + typed DELETE confirmation; profile anonymized). Sessions management moved here from the old Session section, and Username lives here now too.
- **About folded into Profile**, and the whole Profile section rebuilt into organized grids with a sticky live profile preview that follows you down the page: searchable toggle-chip pickers for interests and languages, platform-icon link rows with drag/up-down reordering (profiles no longer print raw URLs), a drag-to-reorder profile layout picker, a richer presence-mode picker, and equal-height cards with bottom-pinned save buttons.
- **Server tags polished** in both Settings and server settings: bordered pill, searchable picker showing the currently displayed tag, and a live pill preview with custom color when a server picks its tag.

### Admin, verified servers & notifications

- **Analytics repaired:** Postgres folded unquoted count aliases to lowercase, so every dashboard stat read as zero and the charts were empty. Counts return correctly again on both dialects — daily activity, registrations, and top-users graphs populate, the role distribution is clamped, empty charts show an honest empty state, and a Verified Servers stat card was added.
- **Verified servers (new):** admins verify servers from a new Admin → Servers tab; verified servers show a blue checkmark next to their name in the sidebar header, Discover, the server-settings preview, and invite link cards — live via realtime.
- **In-app notification inbox retired:** the rail bell and its dialog are removed and the server no longer writes inbox rows. Push delivery (FCM on Android, desktop OS notifications) is unchanged.

### Developer badge

- **"Develops the App" badge:** a new profile badge using the Veyra logo mark, granted to the developer's account and pickable in the admin badge manager.

### Fixes

- **Profile edits appear everywhere instantly:** Settings saves previously left the cached auth user stale, so friends could keep seeing the old name/avatar until they restarted the app. Saves now refresh the session cache, with an additional refresh on app resume.
- **Chained messages no longer jump:** the hover timestamp is drawn in the avatar gutter (zero layout shift) and the message menu no longer dismisses itself from scroll anchoring — right-clicking a chained message now behaves.
- **Friends page duplicates fixed:** reciprocal accepted friend requests no longer render the same person twice in Online and Active Now.

### Downloads (once published)

- Windows: `Veyra1.3.1.exe`
- Android: `AndroidVeyra1.3.1.apk`
- Update metadata: `latest.json`

## Veyra 1.3.0

The Discord-parity release: full servers with channels, roles, emoji and stickers; a real Friends page with message requests; richer profiles, gradients and tags; and a ground-up pass on notifications, settings, mobile, and security.

### Servers (new)

- **Full Discord-style servers:** categories and text channels with drag-and-drop organization, per-channel permission overwrites, threads, roles with colors/hoisting/mentionability and drag-to-reorder priority, a dedicated server-settings page (Overview, Channels, Members, Roles, Emoji, Stickers, Invites, Audit Log, Danger Zone), and a members rail with role-colored names.
- **Banners that actually show:** the server banner (image or color gradient) now fills the top of the sidebar channel list, and uploads go through a drag-to-reposition crop editor with a Reposition action for existing banners.
- **Server profile:** name, icon, banner, banner color presets, a 50-character description, up to 5 traits, and a live preview card — all shown in invite link cards.
- **Server tags — free for everyone:** servers define a ≤4-character tag with one of 12 custom SVG badge icons, tinted by a tag color. Members pick one tag in Settings → Server Tags; it renders next to their name in messages, the member list, and profiles.
- **Invite links that look like servers:** pasting or DM-sending an invite renders a rich card (banner, icon, description, live member count, Join button, expired state) instead of a generic link preview, refreshed within a minute of server changes.
- **Creation templates:** pick Create My Own, Gaming, Friends, Study Group, or School Club — each seeds real categories and channels — or join via an invite code right in the same dialog.
- **Moderation:** kick, ban (with reason, banned-users list, and join blocking), and timeouts (10m–1w) with role-hierarchy enforcement; channel drag-and-drop, permission overwrites, and an audit log with search, action filters, and pagination.
- **Invite dialog:** Discord-style friend picker (search, one-tap DM invites), copyable 30-day link, and an Edit link shortcut into settings.

### Friends, DMs & profiles

- **`/friends` page:** Online / All / Pending / Add Friend tabs, search, blocked-account banner, Active Now panel, and per-friend Message/Remove/Block actions.
- **Message requests:** people who aren't your friends can start a chat via a Message button on their profile — gated by their new "Allow message requests" privacy setting (on by default). Requests arrive under a dedicated **Message Requests** sidebar entry with a red count badge; accepting turns the chat into a normal DM, declining deletes it.
- **Close Chat:** closing a DM hides it from your list only (messages intact); it reappears on the next message, and the conversation is permanently deleted only once *both* sides have closed it.
- **Compact DM list:** groups now live in Direct Messages, rows are tighter on desktop and Android, and the sidebar gains Friends / Message Requests / Announcements / Global Chat nav rows with unread badges.
- **Ignore users:** alongside Block (which unfriends and hides messages), Ignore silences a user's notifications without touching the friendship. Both lists live in Settings → Privacy & Security → Blocked & Ignored Users.
- **Profiles:** full-bleed 2:1 banners blended into the profile gradient, gradient presets (8) and an 8-direction angle picker with a live preview, and tag display on profiles/messages/member lists. Custom server emoji and stickers now work everywhere — in chat text (`:name:`), the emoji picker, and the `:shortcode:` autocomplete — with the cache refreshed instantly after upload.

### Chat, media & GIFs

- **Bigger, calmer messages:** 15–16px text with Discord line-height, emoji scaled to match (1.5em), and single-emoji messages rendered jumbo.
- **Discord-familiar chat UI:** grouped message chains, role chips and owner crowns in headers, hover actions, cursor-anchored menus with media Save, and a mobile long-press action sheet at parity.
- **GIFs by URL:** the picker no longer downloads and re-uploads GIFs — the CDN URL is stored directly, so sends are near-instant. Pasted Tenor/Giphy/Discord CDN links (and direct `.gif` links) render as inline GIF embeds with the raw link text hidden; copying a GIF-only message copies the GIF's own link. Hovering any sent GIF — attachment or embed — offers a gold star that saves it to your synced Favorites. (Trade-off: these GIFs live on the provider's CDN; if a link dies upstream, the embed degrades gracefully.)
- **Media repairs:** video lightbox sizes from real dimensions over signed URLs, inline videos keep their natural aspect with a duration badge, multi-photo grids fill their cells evenly, and forwarded storage media is re-hosted into the target chat so recipients can actually load it.
- **Shift+Backspace** while hovering your own message deletes it instantly (optimistic, restored on server error).
- **Emoji autocomplete:** Discord ranking (prefix matches first), full-composer-width panel that grows tall, keyboard navigation with scroll-follow, and a Twemoji URL fix (VS16 kept between ❤️ and ZWJ) plus native-glyph fallback for emoji the CDN lacks.

### Notifications

- **Firebase only:** the parallel ntfy path is removed — push is Firebase Cloud Messaging to registered device tokens (Android), plus desktop OS notifications while unfocused. Queue jobs carry device tokens; test notifications in Settings now ping your actual devices.
- **New Settings → Notifications** section: per-channel modes (All messages / Mentions only / Digest / Off), digest cooldown, and delivery notes. Mentions (including `@everyone` from admins) always break through except in Do Not Disturb.
- Blocked and ignored users no longer trigger notifications to you, on any surface.

### Settings, admin & mobile

- **Searchable settings:** sidebar search jumps to any card ("music", "banner", "tags", "blocked"…), Profile gets quick-jump chips, sections sync to the URL (`?section=`), and forms use Discord's floating **"Careful — you have unsaved changes!"** bar (Server Profile, About, Profile Gradient).
- **Admin dashboard performance:** daily stats rewritten from hundreds of correlated scans to three range GROUP BYs merged in memory, counts/top-users cached for 60s, new server/moderation stat cards, and a 7D/14D/30D activity range switcher.
- **Mobile:** the layout now tracks the visual viewport so the composer stays clear of the on-screen keyboard (iOS included), latest message stays pinned while typing, larger touch targets in channel/settings lists, Settings search on mobile, and safe-area padding on the sidebar user card. PWA install, swipe-to-reply, long-press actions, and safe-area handling were added in the waves before this.
- **Security:** login no longer leaks account existence via timing (scrypt always runs), native pairing exchange is rate-limited, role-hierarchy enforced for kick/ban/timeout, CSP gained `form-action 'self'`, and index additions back the new analytics queries.

### Downloads (once published)

- Windows: `Veyra1.3.0.exe`
- Android: `AndroidVeyra1.3.0.apk`
- Update metadata: `latest.json`

## Veyra 1.2.10 HF (native 1.2.11)

Hotfix release that moves the native apps' primary host from Altare to Vercel and repairs the in-app update channel.

### Native apps

- **Vercel is now the primary host** for the Windows desktop and Android shells (`veyra-pink-mu.vercel.app`); `veyra.go.altare.global` remains as the automatic failover origin. Altare app hosting is degraded, so new installs and shells now land on Vercel directly instead of eating a failed-load retry first.
- Internal version is `1.2.11` (the `HF` suffix can't be expressed in semver, and the update checkers compare numeric components only) — this bumps `minAppVersion` so existing 1.2.10 installs are prompted to update.

### Update channel fix

- **Release artifacts moved to a public repo.** `shanbase/Veyra` is private, so `releases/latest/download/latest.json` and asset URLs 404'd for the unauthenticated server-side fetch — `/api/app-version` returned `no_release` and in-app updates could not work at all. Artifacts now publish to `shanbase/veyra-releases` (public, binaries only), and `/api/app-version` falls back to it when the canonical repo URL fails.

### Downloads (once published)

- Windows: `Veyra1.2.10_HF.exe` (shell reports 1.2.11)
- Android: unchanged — no new APK in this hotfix (keystore/signing pending); the Capacitor config and failover plugin are already switched for the next build.
- Update metadata: `latest.json`

## Veyra 1.2.10

Calls get dramatically better audio and Messenger-style history, plus the biggest infrastructure upgrade yet: geographically distributed read replicas serving Vercel traffic.

### Voice calls

- **Opus codec for call audio** — browsers with WebCodecs encode/decode Opus at 48 kHz (~54-byte frames vs 640-byte PCM, roughly **12× less bandwidth**) with loss concealment for packet loss. Old clients and unsupported browsers automatically fall back to PCM16 — fully backward compatible.
- **Smoother, louder calls:** server-side jitter buffer, ring-buffer mic capture, send-gate hysteresis, and saner frame pacing fix choppy/quiet audio reported on poor connections.
- **Messenger-style call history:** ending a call posts an encrypted system message in the chat — "Audio call", duration, outcome — with a **Call again** button.
- **Unanswered calls auto-cancel after 15 seconds** and the caller's history shows a missed-call entry.

### Performance & infrastructure

- **Regional read replicas:** two streaming PostgreSQL standbys (Los Angeles + Bishkek) replicate the Mongolia primary in real time. Vercel requests are geo-routed by `x-vercel-ip-country` — Americas read from LA, everyone else from Bishkek — cutting database read latency from ~250 ms to ~10–30 ms for global users. Writes, auth, and consistency-sensitive reads always stay on the primary; a dead replica automatically falls back instead of failing.
- **Vercel is now the default app host** for Android and Windows (Altare remains as automatic fallback), so native users get edge functions near them plus the regional database path.
- New `docs/regional-database.md` documents the full replica topology, provisioning, and routing.

### Reliability

- Read pools degrade gracefully: replica connection failures retry on the primary — latency degrades, availability never does.
- Call server and docs updated for the new codec negotiation and auto-cancel behavior.

### Downloads (once published)

- Windows: `Veyra1.2.10.exe`
- Android: `AndroidVeyra1.2.10.apk`
- Update metadata: `latest.json`

## Veyra 1.2.9

The biggest release since launch: fully self-hosted voice calls, closed-app call ringing on Android, GIF favorites, profile songs, and the unreleased 1.2.8 work (upload limits, presence modes, QR friend codes, richer profiles).

### Voice calls (new)

- **Self-hosted 1:1 and group voice calls** across web, Windows desktop, and Android — no third-party call provider. Audio is raw PCM16 streamed over WebSocket to a dedicated call server (`veyra-calls` on Altare) that mixes group audio server-side.
- **Messenger-style call UI:** full-screen call view with your profile pinned on top and participants below, draggable minimized floating card on desktop and mobile, caller avatar and name on the incoming-call screen.
- **Rings when the app is closed (Android):** call invites fire a high-priority FCM push to a dedicated "Calls" notification channel, so the phone alerts even with Veyra fully closed. Tapping opens a full-screen incoming-call screen (over the lock screen where Android permits) with the caller's photo and Accept/Decline.
- **Call audio polish:** phone-style ringtone with haptics, ringback tone while connecting, echo cancellation + noise suppression + high-pass filtering, optional "deafen" mode (local mute-all), and calls work without a microphone — you can still hear and join.
- **Reliable signaling:** invites route through shared realtime plus runtime call-server discovery, with auto-reconnect — fixes "call doesn't exist" errors when clients hit different backends.

### Chat & media

- **GIF favorites sync securely:** favorited GIFs persist per-account in the database, encrypted at rest with the same AES-256-GCM message key — they follow you across devices.
- **Faster, lighter uploads:** images are compressed client-side (AVIF/WebP with fallbacks) before upload and media sends are quicker overall.
- **Per-bucket upload limits** (from 1.2.8): chat media enforces real bucket caps — images/videos 50 MB, voice 45 MB — instead of one flat limit.

### Profiles

- **Profile songs:** add a song to your profile with free search, artwork, and a spinning vinyl player — autoplays for viewers with an opt-out, starts at half volume.
- **Richer profiles (from 1.2.8):** interests, languages, social links, animated video banners, presence modes (online / idle / do-not-disturb), and section ordering.
- **QR friend codes (from 1.2.8):** scan a QR or open a link to send a friend request — or auto-accept when enabled.

### Reliability & operations

- **Maintenance mode** with a runtime admin toggle.
- **Native update controls:** updates are manual-only by default and gated on `min_app_version` — bump it only when the native shell changes. This release bumps it to 1.2.9 because the Android shell gained call permissions (`USE_FULL_SCREEN_INTENT`, lock-screen flags).
- **Altare U3 storage provider** behind `USE_SUPABASESTORAGE=false`, with a migration script — Supabase Storage remains the default and existing media keeps working.
- **Self-healing schema cache** and assorted correctness fixes (friend queries, forwarded-media URLs, Redis scan on v6 clients).

### Downloads (once published)

- Windows: `Veyra1.2.9.exe`
- Android: `AndroidVeyra1.2.9.apk`
- Update metadata: `latest.json`
## Veyra 1.2.8

Reliability and profile-customization release on top of 1.2.7.

### Reliability

- **Per-bucket upload limits:** chat media now enforces the real Supabase bucket caps instead of one flat 25 MB — `chat-images`/`chat-videos` 50 MB, `chat-voice` 45 MB — mirrored client-side in `src/lib/media/uploadLimits.ts`. Profile images/banners keep the 25 MB cap.
- **EZMSG write-behind hardened (`REDIS_EZMSG=true`):** the Redis queue is now FIFO (was LIFO), inserts are idempotent on the client-generated message ID (duplicate keys ack without re-publishing realtime or re-sending notifications), transient failures retry with exponential backoff, and permanent failures dead-letter immediately. Queue depth/retry/dead-letter stats are exposed to admins at `GET /api/admin/ezmsg-stats`.
- **Animated profile banners:** banners accept MP4/WebM videos up to 5 seconds (muted, looping) in addition to images and GIFs; `banner_media_kind`/`banner_media_duration_ms` track which renderer to use.

### Profile customization

- **Presence modes:** profiles get `status_mode` — online, idle, or do-not-disturb. Do-not-disturb suppresses push/ntfy delivery (direct @mentions still get through) while the user remains online.
- **Richer profiles:** interests tags, languages, social links (`profile_links` table), and a profile song (HTTPS audio URL with optional artwork) are editable in Settings and rendered on the profile dialog in the owner's chosen section order (`profile_layout`).
- **QR friend codes:** every user gets a friend code (`profile_friend_codes` table) rendered as a QR in Settings at `/settings`. Codes rotate (60s cooldown), revoke, and support opt-in auto-accept. Friends scan the QR or open `/add-friend?code=…` to send a friend request — or be added instantly when auto-accept is on. Camera scanning uses the browser `BarcodeDetector` API with a manual-entry fallback.

### Operations

- **Database strategy documented:** [docs/database-replication.md](docs/database-replication.md) records the decision — MariaDB and PostgreSQL remain alternative primary databases (no live replication), with `db:migrate:postgres` for planned cutovers and managed backups/PITR for disaster recovery.
- **Load-test harness:** `node scripts/load-test.mjs --url <staging> --users email:pass,...` measures login/send/history p50/p95/p99 under concurrent load.

Requires `npm run db:migrate` for the new profile columns and tables (`profile_links`, `profile_friend_codes`, `friend_requests.source`, profile JSON fields).

### Downloads (once published)

- Windows: `Veyra1.2.8.exe`
- Android: `AndroidVeyra1.2.8.apk`
- Update metadata: `latest.json`

## Veyra 1.2.7

Security-hardening, scale, and UX release on top of 1.2.6. Everything below shipped after the 1.2.6 tag.

### Security & integrity

- **Write-path lockdown:** the generic data API no longer lets users forge receipt timestamps (`read_at`/`delivered_at`), rewrite reply links, backdate messages, or flip server-managed flags like `is_forwarded`; bulk inserts/updates/deletes are capped at 200 rows and filter/`in`/`OR` clause sizes are bounded.
- **Rate limits everywhere:** `/api/data`, profile uploads, chat uploads, pairing, email-verify, and password-reset endpoints are all limited — shared Redis counters when `REDIS_URL` is set, in-memory fallback otherwise. Auth limiter maps are cleaned up so they can't grow unbounded.
- **Infra errors don't leak:** database/network failures return a generic `503` instead of raw driver messages.
- **Content-Security-Policy** header on all responses.
- **Push token ownership:** an FCM token binds to the newest account that registers it — fixes push delivery when two accounts share one device.
- **Message reports:** new `message_reports` table; users can report any visible message but can only file their own reports and can't read them back — admins can review all reports.

### Scale & reliability

- **Realtime past 200 members:** conversation-scoped tables broadcast on per-conversation HMAC topics instead of fanning out to every member; group membership and recipient fan-out are capped, and groups are limited to 500 members.
- **Optional Redis write-behind (`REDIS_EZMSG=true`):** message inserts can queue in Redis and drain to MariaDB asynchronously with pending-read merging — off by default, disabled on Vercel, falls back to direct writes on Redis failure.
- **Redis hardening:** rate-limit counters are atomic Lua (`INCR`+`PEXPIRE`, crash-safe, self-healing TTLs); admin-role cache TTL is 60s so role changes propagate fast; EZMSG dead-letter list capped at 1,000 entries.
- **Clients resync on reconnect:** conversation history refetches when the realtime channel recovers; native API `401`s emit auth-state events so apps re-authenticate instead of failing silently.
- **Dead code cleanup:** unsupported RPCs and unused paths removed.

### Chat UX

- **Message chaining:** consecutive messages from the same sender within 5 minutes group visually — avatar/name/time once at the top, compact continuations, per-message timestamp on hover at the end of the text (or bottom-right for media).
- **Icon receipts:** outgoing status is clock while sending, single check sent, double check delivered, green double check read — no more text labels; ticks show at the end of your chain.
- **Attachment cap:** up to 10 files per message across picker, paste, and drag/drop.
- **Discord-style message menu:** right-click (desktop) or the hover "…" button opens quick reactions plus reply, edit (own messages), react, delete, forward, copy text, copy message ID, pin, and report. The menu anchors at the cursor, flips at screen edges, stays inside the chat area, and the mobile long-press sheet mirrors the same actions.
- **Forwarding:** sends a copy (text + media) to any DM or group, rendered with a "Forwarded" label and accent line via the new `is_forwarded` flag.
- **Typing indicator:** moved to Supabase Realtime broadcast — near-instant, works in group chats (was DM-only), receivers self-expire after ~3s.
- **Stick-to-bottom:** the chat stays pinned to the latest message on send/receive unless you scroll up; it re-engages at the bottom and a resize observer keeps it pinned through media loads, edits, and reactions — applied before paint.
- **Flicker-free media sends:** image/video/voice/file previews stay visible until signed remote URLs are cached, then swap seamlessly.
- **Client spam brake:** too many sends in a short window shows a blocking "Take a rest" notice until acknowledged.

### Android

- **In-app self-update:** downloads the APK natively with live progress, then hands off to the system installer automatically — no more browser hand-off.
- **Native failover:** the app loads `https://veyra.go.altare.global` and automatically retries `https://veyra-pink-mu.vercel.app` if the primary host fails.
- **Permissions:** generated manifest now declares `REQUEST_INSTALL_PACKAGES`, `POST_NOTIFICATIONS`, and microphone permissions via configure scripts (generated `android/` stays gitignored).

### Desktop

- **Native failover:** same primary/secondary pair — the window hops to Vercel on load failure, retries the primary after 30s if both are down, and update checks try both origins.
- **Update UX:** dedicated update window with download progress, integrity-checked installers, and restart-to-update flow (carried from earlier work).

### Downloads (once published)

- Windows: `Veyra1.2.7.exe`
- Android: `AndroidVeyra1.2.7.apk`
- Update metadata: `latest.json`

## Veyra 1.2.6

Fixes and hardening release on top of 1.2.5:

- **Notifications actually deliver:** push no longer requires an ntfy topic — FCM device tokens receive notifications independently. Users without saved preferences now get sensible defaults (DMs and announcements immediate, Global Chat off), and `@mention`/`@everyone` overrides channel settings so mentions always push.
- **Pair-device auth bounce fixed:** after signing in on Android/desktop (or password login), the app navigated before the session resolved and bounced back to the auth page — it only worked on the second attempt. The user is now resolved synchronously before navigation on every auth path.
- **Auth UX:** "check your spam or junk folder" hint, a Resend confirmation email button (new rate-limited, captcha-protected endpoint), and signup switches straight to the login form.
- **Friend requests are live:** incoming requests appear instantly via realtime instead of only after restarting the app, and accepting one shows the new DM in the sidebar within ~150ms. Friend-request profile lookups are batched.
- **Blocking enforced everywhere:** blocked users can no longer send messages in existing DMs or be added to groups — previously blocking only prevented *creating* a new conversation.
- **Upload scope hardening:** chat uploads now verify the target conversation/scope and are rate-limited; message content is capped server-side; LIKE wildcards are escaped.
- **Desktop notifications respect settings:** the tray now honors off/digest modes and @mention overrides instead of pinging on every message.
- **Correctness fixes:** poll votes are atomic (no double-voting races), digest cooldowns can't double-fire, deletes work on composite-key tables, sole-member groups can be left, and markdown parsing is depth-capped.
- **Faster uploads:** multiple attachments upload in parallel instead of one-by-one.
- **Database:** new `messages(conversation_id, read_at)` index for unread counts/receipts.

### Downloads (once published)

- Windows: `Veyra1.2.6.exe`
- Android: `AndroidVeyra1.2.6.apk`
- Update metadata: `latest.json`

## Veyra 1.2.5

Feature release on top of 1.2.4:

- **Reactions on every surface:** emoji reactions now work on Global Chat and Announcements, not just DMs and groups. `message_reactions` supports all three message tables and live updates broadcast correctly.
- **Duplicate DM fix:** accepting a friend request (or opening `get_or_create_dm`) can no longer create two conversations for the same pair — a new `dm_pairs` table makes conversation creation atomic.
- **Mute any chat:** per-conversation mute for DMs and groups, plus a Global Chat mute toggle. Muted chats stay visible but stop all notifications. Bell-off indicators appear in the sidebar; toggles live in the chat header and DM menu.
- **Push notifications without extra apps:** Android registers for Firebase Cloud Messaging automatically (`@capacitor/push-notifications` + `FCM_SERVICE_ACCOUNT_JSON` server-side; dead tokens are retired automatically). The Windows desktop app shows native OS notifications for incoming messages while unfocused — click to jump back in.
- **Redis does more heavy lifting:** auth sessions are cached (60s, instant invalidation on logout/password change/revoke), admin role flags are cached per user, schema metadata and conversation member lists are shared across serverless instances, and signed media URLs are cached for 50 minutes — fewer round-trips to the database on every request.
- **Performance:** new indexes on `message_reactions(message_id)` and `messages(reply_to_id)`; message history loading is unchanged.
- **Attachments are permanent:** the 14-day attachment expiry is removed. Images, videos, voice notes, and files are kept forever unless `ATTACHMENT_RETENTION_DAYS` is explicitly set.
- **PostgreSQL fixes:** the `client.query() already executing` deprecation warning is resolved, and the PostgreSQL schema gained the new tables/columns (`dm_pairs`, `muted`, `global_muted`).

### Downloads (once published)

- Windows: `Veyra1.2.5.exe`
- Android: `AndroidVeyra1.2.5.apk`
- Update metadata: `latest.json`

## Veyra 1.2.4

Hotfix release on top of 1.2.3:

- **Android update loop fix:** the update checker now reads the installed version from the native package (`App.getInfo()`) instead of the web build's `VITE_APP_VERSION`, which was unset on the deployed web app and made every 1.2.3 install believe an update was available. Versions are normalized (`v` prefix stripped) and compared numerically.
- **Android microphone permission:** the generated Android manifest now declares `RECORD_AUDIO`/`MODIFY_AUDIO_SETTINGS`, so voice-message recording triggers the real Android runtime prompt instead of failing silently. The recorder no longer trusts the WebView Permissions API on native (which misreports `denied`) and shows actionable Settings instructions when permission is refused.
- **Instant media sends:** images, videos, files, GIFs, and voice messages now render immediately as optimistic messages backed by local blob previews, then swap to signed remote URLs when the upload and insert finish. Failed uploads remove the optimistic message and restore the composer draft.
- **GIF picker upgrade:** new Favorites tab (per-device, persisted in localStorage), press-and-hold or star-button favoriting with a hollow/filled yellow star, sharper `fixed_width` previews, larger mobile-friendly tiles, and improved search layout.
- **PostgreSQL support:** setting `USE_MARIADB=false` switches the API to PostgreSQL (`POSTGRES_*` env vars, plain TCP, no TLS). `database/schema.postgres.sql` mirrors the MariaDB schema and `npm run db:migrate` picks it automatically. See `docs/postgres.md`.
- **Reliability fixes:** reaction add/remove now rolls back the optimistic state on failure and scopes deletes to the current user; Google sign-in tolerates a concurrent first-login profile race.

### Downloads (once published)

- Windows: `Veyra1.2.4.exe`
- Android: `AndroidVeyra1.2.4.apk`
- Update metadata: `latest.json`

## Veyra 1.2.1 (upcoming)

Hotfix release on top of 1.2.0:

- **Android update checker:** release metadata is now fetched through the Veyra API (`GET /api/app-version`) instead of directly from GitHub, fixing "Veyra could not reach the release server" caused by CORS-blocked release download redirects in the Android WebView. The desktop updater uses the same endpoint.
- **Announcement polls:** fixed poll creation in Announcements (channel naming mismatch rejected by the backend) and polls now update live for all viewers.
- **Poll display:** hardened date parsing so polls and messages no longer show "Invalid Date", and polls that cannot be loaded show a clear unavailable state instead of loading forever.
- **Faster polls:** poll creation is a single transactional API call instead of 4–5 sequential requests.
- **Faster chat loading:** media URLs in a message page are signed with one batched request instead of one request per message.
- **Desktop updater:** updates now download automatically with live progress (Discord-style), re-prompt if the window was closed mid-download, and re-check every 6 hours.

### Downloads (once published)

- Windows: `Veyra1.2.1.exe`
- Android: `AndroidVeyra1.2.1.apk`
- Update metadata: `latest.json`

## Veyra 1.2.0 (upcoming)

Reliability, security, and experience update. Highlights:

- **Message encryption at rest:** message content in DMs, group chats, Global Chat, and announcements is encrypted with AES-256-GCM before storage in MariaDB (`MESSAGE_ENCRYPTION_KEY`). This is not end-to-end encryption; see `docs/message-encryption.md`.
- **Redis rate limiting:** auth endpoint limits are shared across API instances when `REDIS_URL` is configured, with in-memory fallback.
- **Session management:** users can list and revoke sessions (`GET /api/auth/sessions`, `POST /api/auth/sessions/revoke`); password changes now revoke all sessions.
- **Optional Altare Queues:** environment-gated background job publishing for notifications, disabled by default with inline fallback (`docs/queues.md`).
- **Realtime resilience:** clients resync conversation history when the realtime channel recovers, and presence heartbeats keep online/typing state fresh.
- **Desktop updater:** non-blocking update check with a dedicated progress window, download status, and retry/failure handling instead of a silent startup install.
- **Android updater:** update prompt now shows release details and surfaces check/download failures.
- **CI:** pull requests run lint, server tests, and a production build.

### Downloads (once published)

- Windows: `Veyra1.2.0.exe`
- Android: `AndroidVeyra1.2.0.apk`
- Update metadata: `latest.json`

## Veyra 1.1.8

This is a maintenance release that fixes Google OAuth callback error handling.

### Authentication

- Fix the callback's `returnTo` variable scope so database, token-exchange, and profile errors can reach the intended OAuth error handler without triggering `ReferenceError: returnTo is not defined`.
- Preserve the original destination when Google sign-in rejects an unsupported email address.

The reported `ECONNREFUSED` error was caused by the MariaDB service being offline, not by the OAuth callback. MariaDB must be running and reachable for account creation and session operations to succeed.

### Downloads

- Windows: `Veyra1.1.8.exe`
- Android: `AndroidVeyra1.1.8.apk`
- Update metadata: `latest.json`


## Release prerequisites

1. In GitHub repository settings, add these Actions secrets from the same Android release keystore: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`. Create the keystore once and back it up securely; never regenerate it for subsequent releases or commit it to Git. Android only accepts an update when the APK is signed by the same key as the installed app.
2. Make the repository public so installed apps can fetch release metadata and assets without credentials.
3. Confirm the release workflow passes before publishing a version tag. Keep using the same Android release keystore for every version so existing installations can update in place.

## Publish a release

1. Merge the desired code to `main`.
2. Create and push the next unused semantic version tag, such as `v1.1.8`. Tags must increase monotonically; never reuse a published version.
3. Wait for **Publish Veyra release** to finish on GitHub Actions.
4. Open the GitHub Release and confirm it contains exactly the versioned Windows installer, Android APK, and `latest.json`.
5. Install the APK on an Android device and run the Windows installer on a test machine before announcing the release.

```sh
git switch main
git pull
git tag v1.1.8
git push origin v1.1.8
```

## Required assets and metadata

For version `1.1.8`, the release workflow produces:

- `Veyra1.1.8.exe` — Windows x64 NSIS installer.
- `AndroidVeyra1.1.8.apk` — release-signed Android APK.
- `latest.json` — update metadata downloaded by both apps.

Metadata shape:

```json
{
  "version": "1.1.8",
  "tag": "v1.1.8",
  "windows": {
    "file": "Veyra1.1.8.exe",
    "url": "https://github.com/OWNER/REPO/releases/download/v1.1.8/Veyra1.1.8.exe"
  },
  "android": {
    "file": "AndroidVeyra1.1.8.apk",
    "url": "https://github.com/OWNER/REPO/releases/download/v1.1.8/AndroidVeyra1.1.8.apk"
  }
}
```

The workflow generates the metadata URLs from the repository and tag. Do not hand-edit `latest.json` or upload a different asset name. Desktop shows a dedicated update window after launch: it reports the available version, downloads with live progress, and only installs after the user chooses **Restart to update**; failures offer retry or defer to the next launch. Android shows release details and opens the APK download after confirmation; the user then confirms installation in Android. Choosing **Later** dismisses the prompt; both apps check again on the next launch.

## Troubleshooting

- If a release build fails before Android signing, verify all four Android signing secrets are present and match the backed-up keystore.
- If Android reports that the update cannot be installed, verify the package ID is unchanged and that the APK uses the original release signing key. A debug APK cannot update a release-signed installation.
- If an app reports no update, verify the GitHub Release is published (not draft), `latest.json` is attached, and both versioned files match its URLs.
- Windows installers are currently unsigned. Windows may show SmartScreen or publisher warnings; code-signing certificates are a separate release prerequisite for trusted publisher presentation.
