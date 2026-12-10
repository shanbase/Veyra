# Message encryption at rest

Veyra encrypts sensitive message content on the server before it is written
to the database, and decrypts it when an authorized client reads it back.

**This is not end-to-end encryption.** The Veyra API holds the keys and
performs both operations. Global Chat and Announcements remain fully
accessible to the backend for moderation, reporting, and abuse prevention.
Do not describe Veyra as end-to-end encrypted — in product copy, legal
pages, or anywhere else.

Implementation: `server/services/encryption.mjs`, wired into
`server/api/data/queries.mjs` (encrypt on insert/update) and
`server/api/data/index.mjs` (decrypt after cache reads).

## What is encrypted

| Table | Field | Notes |
| --- | --- | --- |
| `messages` | `content` | Direct messages and group chats |
| `global_messages` | `content` | Global Chat |
| `announcement_messages` | `content` | Announcements |
| `polls` | `question` | Poll questions shown in chat |

Everything else is intentionally plaintext: attachments (`image_url` — a
signed-URL reference, not bytes), usernames, conversation names, poll
option labels (short structured choices in a `VARCHAR(255)` that cannot
fit the encryption envelope), reactions, and all metadata.

## Algorithm and format

- AES-256-GCM, 32-byte key, random 12-byte IV per value.
- Stored form: `veyra:v1:` + base64url(`iv || authTag || ciphertext`).
- Values without the prefix are legacy plaintext and remain readable —
  decryption passes them through unchanged, so old rows keep working.
- A value that fails GCM authentication decrypts to the fixed placeholder
  `[This message could not be decrypted.]` (`DECRYPTION_FAILED_TEXT`)
  rather than throwing or leaking partial plaintext.

## Keys and rotation

| Variable | Purpose |
| --- | --- |
| `MESSAGE_ENCRYPTION_KEY` | Current key: base64-encoded 32 bytes. Encrypts all new writes. |
| `MESSAGE_ENCRYPTION_KEY_PREVIOUS` | Comma-separated retired keys, tried in order when decrypting older ciphertext. |

- Startup: `assertEncryptionConfig()` fails fast on malformed keys (wrong
  length/encoding). With **no key configured**, the server logs a warning
  and stores plaintext — acceptable for local dev, never for production.
- Rotation: set `MESSAGE_ENCRYPTION_KEY` to the new key and move the old
  one into `MESSAGE_ENCRYPTION_KEY_PREVIOUS`; old ciphertext stays
  readable. Optionally re-encrypt history with the backfill below, then
  drop the previous key.
- Backfill: `npm run db:encrypt:messages` rewrites plaintext rows in
  place; `-- --dry-run` previews counts without writing. Safe to re-run
  (already-encrypted values are skipped).
- **Never** expose either key to clients or logs; never give them a
  `VITE_` prefix. Losing a key destroys the readability of everything it
  encrypted — include keys in the backup set (see
  `docs/database-replication.md`).

## Cache safety rule

Decryption happens **after** the Redis read cache
(`server/api/data/index.mjs`): Redis only ever stores ciphertext. Never
move decryption before `cachedRead` — plaintext message content must not
enter Redis (see `docs/redis.md`).
