-- Track 155: browser_sessions also holds one row per host whose apply page
-- offered only sign-in choices (`signin:{host}`), written only by the
-- dashboard's Sign-ins tab after the candidate signed in themselves.
-- SQLite cannot alter a CHECK constraint, so the table is rebuilt as in 0017.
-- Still only a status, a short detail, and a timestamp: never credentials,
-- cookies, or page content.
CREATE TABLE browser_sessions_next (
  site TEXT PRIMARY KEY CHECK (site = 'handshake' OR site GLOB 'workday:*.myworkdayjobs.com/*' OR site GLOB 'signin:?*.?*'),
  status TEXT NOT NULL CHECK (status IN ('connected', 'signed_out', 'unknown')),
  detail TEXT NOT NULL,
  checked_at TEXT NOT NULL
);
INSERT INTO browser_sessions_next (site, status, detail, checked_at)
  SELECT site, status, detail, checked_at FROM browser_sessions;
DROP TABLE browser_sessions;
ALTER TABLE browser_sessions_next RENAME TO browser_sessions;
