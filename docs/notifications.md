# Notifications

Veyra notifications are **push-only**, driven from
`server/services/notifications.mjs`:

- The in-app inbox UI was retired in 1.3.1 (no bell, no dialog). Server-side
  `user_notifications` rows may still be created for social events and
  remain owner-readable through `/api/data`, but nothing in the client
  surfaces them — do not rebuild UI against them without a deliberate
  product decision.
- Delivery channels: FCM push to native devices, and desktop OS
  notifications while the Electron app is open
  (`window.veyraDesktop.showNotification` via the preload bridge). There
  is no ntfy path anymore (`send-ntfy` survives only as a legacy function
  name mapped to the FCM test push).

## Preferences

Per-user rows in `notification_preferences` (read by the server fan-out;
the Settings UI for editing them was removed, rows are managed via the
data API / defaults):

- Per-channel mode for `dm`, `global`, and `announcement`:
  `off` / `every` / `mentions` / `digest`.
- Optional custom `*_custom_enabled` + title/body templates with `{user}`
  and `{message}` placeholders.
- `digest_cooldown_minutes` (default 15) for digest coalescing, tracked in
  `notification_digest_state` keyed by `channel_key`
  (`dm:<conversation_id>` for DMs).

Fan-out (`notifyNewMessage`, on message-table inserts): DMs go to the other
conversation members; global/announcements go to all users with
preferences. The push body is media-aware (`messageNotificationPreview`):
text messages show their text, poll markers read "Sent a poll", and
media-only messages read "Sent an image" / "Sent a video" / "Sent a voice
message" (plain image URLs — GIFs included — count as images; multiples
collapse to "Sent 3 images", mixed kinds to "Sent N attachments"). Recipients who blocked **or ignored** the sender are excluded
(one union check over both tables) in every channel — blocking alone does
not unfriend global-chat senders, so the check is explicit. For server
channels, `@everyone` push gating uses the sender's computed
`MENTION_EVERYONE` permission bit, not the platform app-role admin check
(that check remains only for global/announcements). Social events
(friend request received/accepted, message request received/accepted) are
generated server-side in the same module
(`notifyFriendRequestReceived`, `notifyMessageRequestReceived`, …).

## Delivery

- **FCM (HTTP v1):** service-account JWT (`FCM_SERVICE_ACCOUNT_JSON`;
  unset disables native push entirely — in-app/desktop delivery still
  fires). Device tokens live in `native_push_tokens` (written by the
  Android app through `/api/data`, owner rows only, auto-disabled on
  `UNREGISTERED` errors). General pushes carry
  `notification_id`, `conversation_id`, `server_id`, `channel_id`,
  `friend_request_id`, `sender_id` for tap routing
  (`pushNotificationActionPerformed` in `src/lib/api/pushNotifications.ts`).
- **Queues:** delivery goes through `enqueueJob('notifications.deliver', …)`
  (`server/services/queues.mjs`) with a random idempotency key; without
  Altare Queues configured, the same job executes inline. The queue worker
  forwards back to `POST /api/queues/deliver` (worker-secret protected) —
  see `docs/queues.md`. Critical paths must not depend on the queue.
- **Call signaling** uses dedicated data-only payloads (`type=veyra_call`
  rings with per-user HMAC action tokens, `type=veyra_call_update` stops)
  handled by the native layer before Capacitor sees them — see
  `docs/calls.md`.

## Test push

Settings → Notifications can send a test push
(`POST /api/notifications/test`, also reachable via the legacy
`supabase.functions.invoke('send-ntfy')` façade mapping). It fans out to
the current user's registered devices only.
