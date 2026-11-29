-- Drop tables that are no longer referenced by the application.
--
-- Safe to run on both MariaDB and PostgreSQL (same syntax). Idempotent.
-- Review first with:  node scripts/audit-tables.mjs
--
-- ---------------------------------------------------------------------------
-- Group 1 — verified dead:
--
-- notification_trigger_events: legacy dedupe table from the retired Supabase
-- edge-function notification path (DB trigger -> send-ntfy function). The
-- current notification fan-out (server/services/notifications.mjs) never reads or
-- writes it, and the generic data API explicitly blocked all access to it.
-- ---------------------------------------------------------------------------

DROP TABLE IF EXISTS notification_trigger_events;

-- ---------------------------------------------------------------------------
-- Group 2 — orphaned tables from the abandoned "servers" feature
-- (branch commit 79a2e6b "1.3.0: add servers...", never merged to main).
-- They exist in the live database but are NOT in database/schema*.sql and no
-- code references them. Uncomment after confirming they hold no data you
-- need — the audit script prints row counts:
--   node scripts/audit-tables.mjs
-- ---------------------------------------------------------------------------

-- DROP TABLE IF EXISTS server_bans;
-- DROP TABLE IF EXISTS server_categories;
-- DROP TABLE IF EXISTS server_channels;
-- DROP TABLE IF EXISTS server_invites;
-- DROP TABLE IF EXISTS server_members;
-- DROP TABLE IF EXISTS server_roles;
-- DROP TABLE IF EXISTS servers;
