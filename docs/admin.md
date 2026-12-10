# Administration and roles

Veyra has three application roles in `user_roles`, distinct from per-server
role bitfields and from group-conversation roles (`owner`/`admin`/`member` in
`conversation_members.role`):

| Role | UI label | Powers |
| --- | --- | --- |
| `user` | User | Standard member. No row is also treated as `user`. |
| `admin` | Mod | Read across all messages/conversations; post announcements; moderate messages and groups; access Members, Analytics, and Servers tabs. |
| `super_admin` | Admin | Everything `admin` can do, plus Role Management and Admin Logs tabs, and exclusive role grants. |

A user may hold multiple `user_roles` rows (unique key `(user_id, role)`),
but the dashboard and `db:grant-role` treat assignment as one role per user
(the script replaces all rows with a single role).

## Enforcement (server-side is authoritative)

- **Frontend (cosmetic):** `useUserRole()` (`src/hooks/useUserRole.ts`) exposes
  `isAdmin` / `isSuperAdmin`. `/admin` redirects non-admins and only renders
  Role Management and Admin Logs for `super_admin`.
- **`/api/data`:** `policy()` in `server/api/data/policies.mjs` checks
  `isAdmin()` / `isSuperAdmin()` (backed by the Redis/memory role cache in
  `server/services/redis.mjs:cachedUserRoles`). Admins bypass membership
  scoping; `super_admin` manages `user_roles` rows.
- **`/api/rpc`:** `adminCheck()` in `server/api/rpc/shared.mjs` guards the
  admin RPCs in `server/api/rpc/admin.mjs`: `get_user_role_for_admin`,
  `get_admin_analytics_counts`, `get_admin_daily_stats`,
  `get_admin_top_users`, `get_admin_servers`, `admin_set_server_verified`,
  and `admin_set_profile_badges`.

## Dashboard (`/admin`, `src/pages/AdminDashboard.tsx`)

| Tab | Who | Backing code |
| --- | --- | --- |
| Members | admin+ | `src/components/admin/MembersList.tsx`, `MemberCard.tsx` |
| Analytics | admin+ | `get_admin_analytics_counts` / `get_admin_daily_stats` / `get_admin_top_users` (counts normalized in JS — Postgres folds unquoted aliases to lowercase and returns bigint counts as strings) |
| Servers | admin+ | `get_admin_servers` + `admin_set_server_verified` (the `servers` data-API policy is member-only, so admins cannot enumerate servers through `/api/data`) |
| Role Management | super_admin | `src/components/admin/RoleManagement.tsx` |
| Admin Logs | super_admin | `admin_logs` table (insert requires admin role and `admin_id = userId`; audit writes via `src/lib/admin/adminLogger.ts`) |

## Special powers and their only write paths

- **Profile badges:** granted only via `admin_set_profile_badges` — generic
  profile updates strip `badges`. Definitions live in
  `src/lib/chat/badges.ts`; stored ids without a definition are dropped at
  render. `founding_member` is seeded for the first 100 signups;
  `early_supporter` is derived client-side from `profiles.created_at`.
- **Verified servers:** `admin_set_server_verified` toggles
  `servers.is_verified` (admin only; boolean handled dialect-safely via
  `boolParam`). Rendered by the verified badge in sidebars, Discover, and
  invite cards; updates propagate via realtime.
- **Announcements:** posting requires app admin (`announcement_messages`
  policy). Message moderation in servers goes through dedicated RPCs
  (`delete_server_message`, `set_message_pinned`) because the generic data
  policy is sender-only — see `docs/calls.md` for the realtime rationale,
  which applies to moderation RPCs generally.
- **Audit trails:** platform actions land in `admin_logs`; per-server actions
  land in `server_audit_log` (`list_server_audit_log` RPC, server-settings
  Audit Log section).

## Granting roles and bootstrap

```bash
npm run db:grant-role -- --user <user-id-or-email> --role super_admin
```

See `server/scripts/grant-role.mjs` for exact flags; roles accepted are
`user`, `admin`, `super_admin`, `none` (revoke). On a fresh database there is
no admin CLI path until one exists — insert the first `super_admin` row in
`user_roles` directly, then use the dashboard or script thereafter.

## Cautions

- Frontend gating is cosmetic; never add a client-only check for a privileged
  action.
- Role flags are cached (Redis 60s / memory 15s) and invalidated on
  `user_roles` writes — after out-of-band DB edits, expect up to a minute of
  lag, or restart the API.
- Account lifecycle (disable/delete) is separate from roles: see
  `server/api/auth/routes.mjs` (`/api/auth/account/*`). A non-active
  `profiles.status` rejects every authenticated request in
  `authenticateRequest`, whatever the role.
