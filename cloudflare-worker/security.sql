-- Run on the D1 database before enabling authenticated requests. No default accounts.
-- Existing databases created before must_change: run once (skip if the column exists):
--   ALTER TABLE ops_auth ADD COLUMN must_change INTEGER NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS ops_auth (
 employee_id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
 salt TEXT NOT NULL, verifier TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
 must_change INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS ops_sessions (
 digest TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES ops_auth(employee_id),
 version INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ops_session_expiry ON ops_sessions(expires);
CREATE TABLE IF NOT EXISTS ops_attempts (
 bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ops_timetable (
 term TEXT PRIMARY KEY, revision INTEGER NOT NULL, plan TEXT NOT NULL, last_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ops_directory (
 id TEXT PRIMARY KEY, name TEXT NOT NULL
);
