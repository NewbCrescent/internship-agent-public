# Oracle receipts from the tenant's workflow sender were never matched

Found 2026-12-06: the Corvane Oracle run <run id> (job <run id>) was held as a possible submission although the employer's receipt arrived at 2026-12-05T02:14:49Z from `<tenant>.fa.sender@workflow.email.us-ashburn-1.ocs.oraclecloud.com` (subject "Your recent job application for <title> - <req>", body "We received your job application for …").
Every pipeline pass since logged "Receipts: checked 44 possible submission(s) for an employer receipt; 0 marked submitted.", and the run's receipt check read `truncated` from its first check at 2026-12-05T02:18:29Z.

Causes, each with its rule and file:
(1) `STRICT_RECEIPT` (`packages/agent/src/submission-receipts.ts`) had "received your application" but not "received your job application", so the body never read as a receipt.
(2) Oracle's tenant workflow sender was trusted as a provider sender (`providerSender`, atsKind oracle) but was not tied to the attempt unless the company was named in the text or sender name: `atsTenant` returns null for Oracle hosts, and the local part `<tenant>.fa.sender` never equals a tenant anyway.
(3) The cancelled earlier run <run id> of the same job, reopened as not submitted on 2026-11-29, was still returned by `listApplicationReceiptAttempts` (`packages/db/src/application-hold-repository.ts`) with the same title and URL, so the match was ambiguous between the two attempts.
(4) The pass read bodies oldest first, so the 40 CAPTCHA-blocked Ashby and Lever targets plus the four possible submissions made every shared-ATS message after their attempts relevant, and the 100-body budget (and/or the 300-UID window) ran out; every receipt check since 2026-12-01T02:30Z read `truncated`.
(5) Latent: `postingMatch`'s path-id regex took `_1001` from Oracle's `/sites/CX_1001/` instead of the `/job/` requisition, so same-titled Oracle postings (Corvane has three) could never be told apart by requisition.

Fix (Track 183):
`STRICT_RECEIPT` reads "(we have) received your job application" and "your job application has been received"; `NON_RECEIPT` reads their negations and "once we have received your job application" as not receipts.
`oracleTenantSender` ties `<tenant>.fa.sender@…oraclecloud.com` to an attempt whose source or application host is `<tenant>.fa.<…>.oraclecloud.com` (tenant at least 4 characters), never another tenant's sender, a lookalike, or the local part on another domain.
`postingMatch` takes an Oracle Candidate Experience URL's requisition from its `/job/<id>` number, never the `CX_<n>` site number.
A subject reading "Confirm your identity", "Continue to apply", or "Continue your application" is never a receipt, and its body is never read for one (`NON_RECEIPT_SUBJECT` in `receiptHeaderRelevant`).
`listApplicationReceiptAttempts` leaves out a cancelled run with a `reopened-unsubmitted` hold event; a submitted or otherwise cancelled earlier attempt still counts.
`scanForReceipts` reads every header first, then bodies newest first, headers addressed to a target (`receiptHeaderAddressed`: its employer's or tenant's sender, or its company or title in the subject or sender name) before the rest.
The bounds are unchanged: 300 UIDs, 100 bodies, 45 s, 14 days; no clock-skew window was added, since the attempt time is the approval time, before the click.

Details: `docs/technical/06-job-posting-model/435-receipt-confirmed-submissions.md`.

Regressions: the Track 183 cases in `pnpm test:agent:mail:local` (`testing-harness/agent/mail-watch.integration.test.ts`) and `pnpm test:agent:retry` (`testing-harness/agent/automatic-retry.integration.test.ts`).
The confirming cases fail on the old code (the Oracle receipt, the `/job/` requisition, the body-budget priority, and the reopened-attempt exclusion); the strictness cases (other tenants, lookalikes, a 3-character tenant, identity and continue-to-apply subjects, marketing, negations, a cancelled run without the reopen event) guard the widening.

Harness impact: new reusable scenarios in existing suites (Oracle tenant receipt shape, Oracle non-receipt subjects, body-budget priority, reopened-attempt exclusion); no new command, so `testing-harness/manifest.mjs` is unchanged.
Not automatable: the real Gmail mailbox (its volume, the real From name, the real body size).

fixture: modelled (shape from a real receipt, 2026-12-05)

Not resolved until a live check confirms the real receipt: the next pipeline pass's `Receipts:` line marks Corvane submitted, or `pnpm mail:scan --profile real --receipt <run id>` reads "confirmed".
Not verified (no mailbox access): whether the real From name or the rest of the body names the company; the real message count since 2026-11-24 (the 300-UID window); the real body size (a text/html part of 64 KiB or more reads as truncated and can never confirm).
Watcher note: the Gmail watcher saw the mail while the hold was still `form-review` (possible-submission from 02:15:20Z), so the run was not pending then; the pass check is the backstop.

## Refuted causes

- The mail arrived before the attempt time. Evidence: the check's attempt time is the run's submission_approved_at 2026-12-05T02:14:11.557Z (COALESCE(submission_approved_at, updated_at) in listApplicationReceiptAttempts), 38 s before the receipt's 02:14:49Z; the 02:14:50Z events are logged after the click, not used as the attempt time (real profile, read-only, 2026-12-06).
- The 14-day window excluded it. Evidence: the attempt is from 2026-12-05 and the run is counted in every pass's 44 checked (journal 2026-12-05T13:43Z onward).
- The subject or sender was dropped as a verification email. Evidence: the subject matches neither verificationSubject nor NON_RECEIPT, and providerSender accepts an oraclecloud.com sender for an atsKind oracle attempt (the Track 183 fixture with the old code reaches the body and fails at STRICT_RECEIPT).
