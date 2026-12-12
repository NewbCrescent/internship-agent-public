Migration 0041 (Track 221) adds two local caches that let a watcher pass skip work it already did.
`discovery_link_health` holds one row per list link: `kind` is `unavailable` (skipped for 24 hours), `transient` (backed off for 30 minutes), or `short-link` (a list short link and the board link it led to, in `resolved_url`), with a short `reason`, `failure_count` (consecutive failures), `checked_at`, and `retry_after`, indexed by `retry_after`.
Rows whose retry time passed more than a week ago are pruned when a list check opens the cache (`packages/db/src/discovery-link-health-repository.ts`).
`receipt_scan_state` holds one row per mailbox: the mailbox's `uid_validity` and `uid_next` when its last complete receipt check opened it, `attempts_key` (a sha256 of the attempts it checked), and `scanned_at` (`packages/db/src/receipt-scan-state-repository.ts`).
Its `mailbox_key` is the first 32 hex characters of a sha256 of the address and folder, so no address is stored.
Both tables stay local and hold only links, short reasons, counters, and times: never mail content, credentials, or candidate facts.
