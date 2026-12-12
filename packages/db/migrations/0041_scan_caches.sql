-- Track 221: list links found unavailable (skipped for 24 hours; transient failures for 30 minutes) and the board link
-- each list short link led to, so a pass does not fetch them again every time; and each mailbox's UIDVALIDITY and
-- UIDNEXT at the last complete receipt check, so a pass with no new mail does not read the inbox again.
-- Local only: links, short reasons, and times; never mail content, credentials, or candidate facts.
CREATE TABLE discovery_link_health (
  link TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('unavailable', 'transient', 'short-link')),
  reason TEXT NOT NULL,
  resolved_url TEXT,
  failure_count INTEGER NOT NULL DEFAULT 0,
  checked_at TEXT NOT NULL,
  retry_after TEXT NOT NULL
);
CREATE INDEX discovery_link_health_retry_after ON discovery_link_health (retry_after);
CREATE TABLE receipt_scan_state (
  mailbox_key TEXT PRIMARY KEY,
  uid_validity TEXT NOT NULL,
  uid_next INTEGER NOT NULL,
  attempts_key TEXT NOT NULL,
  scanned_at TEXT NOT NULL
);
