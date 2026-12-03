# Workspace SQLite connections lacked a busy timeout

Found 2026-12-03 (Track 139, board blocker `bfd2cc8e19d`, Corvane run `<run id>`).

Evidence: a pipeline pass on Corvane (`<run id>`) failed with `SQLITE_BUSY: database is locked` at `2026-12-03T05:43:14Z`, following an earlier occurrence at `2026-12-03T02:27:48Z`.

Cause: `createDatabase` and `openProfileDatabaseReadOnly` in `packages/db/src/database.ts`, along with `openApplicationAuditDatabase` in `packages/db/src/application-hold-repository.ts`, opened `node:sqlite` `DatabaseSync` handles without a `timeout` option (defaulting to `timeout: 0`, so `PRAGMA busy_timeout` was `0`).
When background watchers or CLI tools (`mail:watch`, `dashboard:serve`, and read-only audit/scoreboard commands) held brief concurrent locks on the workspace SQLite database, SQLite immediately raised `database is locked` instead of waiting.

Fix (Track 139): export `WORKSPACE_SQLITE_BUSY_TIMEOUT_MS = 5_000` in `packages/db/src/database.ts`, pass `{ timeout: WORKSPACE_SQLITE_BUSY_TIMEOUT_MS }` in `createDatabase` and `{ readOnly: true, timeout: WORKSPACE_SQLITE_BUSY_TIMEOUT_MS }` in `openProfileDatabaseReadOnly`, and delegate `openApplicationAuditDatabase` to `openProfileDatabaseReadOnly`.
`acquireApplicationHoldDeliveryLock` in `packages/db/src/application-hold-repository.ts` keeps `{ timeout: 0 }` so non-blocking exclusive delivery and scoreboard lock files continue to fail fast when held.

Regression: `testing-harness/db/sqlite-busy-timeout.integration.test.ts` (`pnpm test:db`).

fixture: modelled (synthetic temp SQLite files with worker-thread lock contention; no page capture)

Not verified live: concurrent scheduled `pipeline:watch`, `mail:watch`, and `dashboard:serve` contention on the real profile database; proven deterministically with concurrent worker-thread lock contention tests.
