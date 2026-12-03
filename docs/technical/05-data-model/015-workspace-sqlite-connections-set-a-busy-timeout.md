Workspace SQLite connections open with an explicit 5,000 ms busy timeout (`WORKSPACE_SQLITE_BUSY_TIMEOUT_MS = 5_000`) so concurrent readers and writers wait out brief locks instead of failing immediately.
`createDatabase` passes `{ timeout: WORKSPACE_SQLITE_BUSY_TIMEOUT_MS }` to `DatabaseSync` before running `PRAGMA` statements and migrations, so `getDatabase()` and `getProfileDatabase()` inherit the timeout.
Read-only workspace connections in `openProfileDatabaseReadOnly` and `openApplicationAuditDatabase` share `{ readOnly: true, timeout: WORKSPACE_SQLITE_BUSY_TIMEOUT_MS }`.
`acquireApplicationHoldDeliveryLock` keeps `{ timeout: 0 }` on its separate lock file so delivery and scoreboard-claim locks stay non-blocking.
