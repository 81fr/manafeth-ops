-- Run on the D1 database before enabling authenticated requests. No default accounts.
-- Existing databases created before must_change: run once (skip if the column exists):
--   ALTER TABLE ops_auth ADD COLUMN must_change INTEGER NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS ops_auth (
 employee_id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
 salt TEXT NOT NULL, verifier TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
 must_change INTEGER NOT NULL DEFAULT 1, email TEXT, phone TEXT
);
CREATE TABLE IF NOT EXISTS ops_sessions (
 digest TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES ops_auth(employee_id),
 version INTEGER NOT NULL, expires INTEGER NOT NULL,
 created_at INTEGER, last_seen_at INTEGER
);
-- Existing databases (2026-12-23 idle sessions; login alerts watch created_at):
--   ALTER TABLE ops_sessions ADD COLUMN created_at INTEGER;
--   ALTER TABLE ops_sessions ADD COLUMN last_seen_at INTEGER;
--   UPDATE ops_sessions SET created_at=expires-14400000 WHERE created_at IS NULL;
CREATE INDEX IF NOT EXISTS ops_session_expiry ON ops_sessions(expires);
CREATE INDEX IF NOT EXISTS ops_session_created ON ops_sessions(created_at);
CREATE TABLE IF NOT EXISTS ops_attempts (
 bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ops_timetable (
 term TEXT PRIMARY KEY, revision INTEGER NOT NULL, plan TEXT NOT NULL, last_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ops_directory (
 id TEXT PRIMARY KEY, name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ops_reset_requests (
 id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, username TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'open', hits INTEGER NOT NULL DEFAULT 1,
 requested_at INTEGER NOT NULL, closed_at INTEGER, closed_by TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ops_reset_open_employee
 ON ops_reset_requests(employee_id) WHERE status='open';
CREATE INDEX IF NOT EXISTS ops_reset_status_time
 ON ops_reset_requests(status, requested_at);
-- Employee email (manager-managed, never shown to other staff) and
-- single-use email reset tokens (digest only). Existing databases:
--   ALTER TABLE ops_auth ADD COLUMN email TEXT;
CREATE TABLE IF NOT EXISTS ops_reset_tokens (
 digest TEXT PRIMARY KEY, employee_id TEXT NOT NULL,
 expires INTEGER NOT NULL, used_at INTEGER
);
CREATE INDEX IF NOT EXISTS ops_reset_token_employee
 ON ops_reset_tokens(employee_id, expires);
-- Employee mobile for free wa.me schedule links (manager-managed only,
-- audit masked). Existing databases:
--   ALTER TABLE ops_auth ADD COLUMN phone TEXT;
-- Camp student links: students attached to winter-camp activities by
-- department heads (write/delete server-checked), readable by signed-in staff.
CREATE TABLE IF NOT EXISTS camp_student_links (
 id TEXT PRIMARY KEY, activity_key TEXT NOT NULL, activity_title TEXT NOT NULL,
 student_id TEXT, student_name TEXT NOT NULL,
 added_by TEXT NOT NULL, added_by_name TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS camp_student_links_activity
 ON camp_student_links(activity_key, created_at);
