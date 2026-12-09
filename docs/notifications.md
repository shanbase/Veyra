# Notifications

Veyra notifications have three layers, all driven from
`server/services/notifications.mjs`:

1. **In-app inbox** — durable rows in `user_notifications`, shown by the bell
   in the server rail (`src/components/notifications/NotificationsBell.tsx`)
   with an unread badge. Rows are created server-side only; clients can
   select their own rows and update `read_at` (or delete) through `/api/data`.
   Every insert publishes a `db-change` on the recipient's user topic, so the
   bell badge updates live and social events also raise a desktop OS toast.
2. **Native push** — Firebase Cloud Messaging to `native_push_tokens`,
   delivered inline or via `POST /api/queues/deliver`
   (`enqueueJob('notifications.deliver', ...)`). Payloads carry
   `type`, `notification_id`, `conversation_id`, `server_id`, `channel_id`,
   `friend_request_id`, and `sender_id`; the Android app deep-links taps via
   `pushNotificationActionPerformed` → `veyra:push-open` → ChatLayout router.
   Call signaling uses dedicated data-only payloads (`type=veyra_call` /
   `veyra_call_update`) handled by the native incoming-call layer before the
   Capacitor plugin sees them — see `docs/calls.md`.
3. **Desktop OS toasts** — while the Electron app is open, message and social
   notifications fire through `window.veyraDesktop.showNotification`.

## Events

| Type | When | Recipient |
| --- | --- | --- |
| `friend_request` | A pending `friend_requests` row is inserted (data API, upsert, or QR friend code) | Receiver |
| `friend_accepted` | A friend request is accepted (data API update, or auto-accepted QR code) | Original sender |
| `message_request` | `get_or_create_request_dm` creates a new pending request conversation | Recipient |
| `message_request_accepted` | `respond_message_request` accepts | Original requester |
| `mention` | A message mentions the user (@user, @everyone/@here with permission, or a held role) and passes their mode/DND rules | Mentioned members |
| `announcement` | Admin announcement post reaches the user | All users passing prefs |
| `message` | DM/group/global/server-channel message passing the user's mode (server channels require a mention) | Conversation members / opted-in users |

Suppression rules, applied before anything is filed:

- People who blocked or ignored the actor never get notified about them.
- Do Not Disturb (`profiles.status_mode`) files the inbox row but skips push,
  except mentions, which still push.
- `friend_request_notifications` / `message_request_notifications` in
  `notification_preferences` (Settings → Notifications) turn the social
  events off entirely.
- Per-channel modes (`dm_mode`, `global_mode`, `announcement_mode`:
  every/mentions/digest/off) and server default notification settings gate
  message fan-out exactly as before; digest claims are recorded in
  `notification_digest_state` with the configured cooldown.

Templates: `dm/global/announcement` title/body templates support `{user}`
(or `{sender}`/`{username}`) and `{message}` (or `{content}`).

## Notes

- Inbox rows are filed even when the user has no registered push devices, so
  web/desktop users still see them in the bell.
- Friend/message request notifications are only filed for genuinely new
  requests — re-opening an existing pending request conversation does not
  re-notify.
