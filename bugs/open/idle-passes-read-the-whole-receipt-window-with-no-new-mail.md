# Idle passes read the whole receipt window with no new mail

Found 2026-12-11 (read-only study of an idle `pnpm pipeline:watch --once --profile real` pass, about 205 s, of which about 108 s went to the receipt mail scan).
The real pass log (`data/profiles/real/pipeline-logs/2026-12-10.log`, UTC times) shows two consecutive doorbell passes, at 2026-12-11T07:10:41.895Z and 07:17:24.988Z, each logging "Receipts: checked 46 possible submission(s) for an employer receipt; 0 marked submitted." after re-reading the same mailbox window.
`application_receipt_checks` in the real profile (read-only) held 106 "absent" and 5 "confirmed" rows, so most passes re-confirmed absences from mail they had already read.

Causes:
1. `checkPendingSubmissionReceipts` (`packages/agent/src/submission-receipts.ts`) read the headers of up to 5,000 messages since the earliest of the pending attempts, and bounded bodies, on every pass, whether or not any mail had arrived since the last pass.
2. Nothing stored the mailbox's UIDVALIDITY and UIDNEXT at the last complete check, so a pass could not tell that the mailbox was unchanged.

Fix (Track 221):
Table `receipt_scan_state` (migration 0041) stores the mailbox's UIDVALIDITY and UIDNEXT at its last complete check under a hashed key, with a hash of the attempts it checked, and `planReceiptScan` decides each pass's read.
With no new mail and every pending attempt's stored check the "absent" result of that complete check, the pass opens the mailbox read-only, reads nothing more, and records nothing ("Receipts: no new mail since the last check at <time>; ..."), so a stored check never looks fresher than the mail it read.
With new mail alone it reads only the messages from the stored UIDNEXT on; a new attempt, a changed attempt set, a UIDVALIDITY change, or a pending attempt whose check is truncated, ambiguous, unavailable, or written at another time reads the whole window as before.
`INTERNSHIP_AGENT_RECEIPT_SCAN=full` reads the whole window every pass, `pnpm mail:scan --receipt` always reads it in full, and the reopen paths keep running their own fresh check.
The pass's `Timing:` line and `pipeline-status.json` show the receipt step's seconds and what it did.
Details: `docs/technical/06-job-posting-model/457-track-221-unavailable-link-cache-and-receipt-scan-skip.md`.

Regressions: `pnpm test:agent:receipt-scan` (`testing-harness/agent/receipt-scan-skip.integration.test.ts`; a pass with no new mail re-reading the inbox, and a pending attempt without its complete check still read in full, fail on the old code), `pnpm test:agent:pass` for the Receipts and Timing lines, and the unchanged Track 85 and Track 212 cases in `pnpm test:agent:retry` and `pnpm test:agent:mail:local`.

Harness impact: new suite `receipt-scan-skip` (`pnpm test:agent:receipt-scan`, local tier, registered in `testing-harness/manifest.mjs`).
Not automatable: Gmail IMAP raising UIDNEXT whenever mail is added to the inbox (RFC 3501; not verified live) and how often new mail arrives between passes.

fixture: modelled (an in-memory read-only mailbox; no real message captured)
