# Workday receipts saying "Thank You for Your Application!" were never matched

Found 2026-12-06: the NCR Voyix Workday run <run id> (job <run id>, tenant `ncr` on `ncr.wd1.myworkdayjobs.com`) was held as a possible submission after its policy submit ended in "Automatic submission failed: page.evaluate: Execution context was destroyed, most likely because of a navigation" (2026-12-06T16:37:03Z).
The employer's receipt arrived at 2026-12-06T16:37:00Z from `<tenant>@myworkday.com` (sender name "<Company> Workday"), subject "Thank You for Your Application!", body "Dear <first name>, Thank you for your interest in the position <title> . We will give careful consideration to your application by reviewing the details you provided against the position …", yet `pnpm mail:scan --profile real --receipt <run id>` printed "Receipt check: absent."

Cause: `STRICT_RECEIPT` (`packages/agent/src/submission-receipts.ts`) knew none of this receipt's wording.
"Thank(s| you) for (your interest and) your application" counted only when followed by "to", "for", or "with", so the subject "Thank You for Your Application!" did not match, and "Thank you for your interest in the position <title>" is not receipt language.
The sender, the time order, the posting match, the body size, and the run's hold all pass (see Refuted causes), so the body was read and rejected at `STRICT_RECEIPT`.

Fix (Track 189): `STRICT_RECEIPT` also reads "thank you for your application" (or "thanks", "thank you so much") followed on the same line by a period or an exclamation mark, spaces allowed (Workday's template puts a space before a period).
Followed by anything else it is still no receipt, and "Thank you for your interest in the position …" alone is still not one.
`NON_RECEIPT`, `NON_RECEIPT_SUBJECT`, the verification subjects, the trusted senders, the time order, `postingMatch`, and the one-best-attempt rule are unchanged, so Workday's account-created, verify-your-email, job-alert, and started-an-application mail stays no receipt.
The run's hold was checked, not changed: a failed submit after its approval, with any note but a pre-click one, is held as a possible submission (`receiptInvestigation` and `mayHaveSubmitted`, `packages/agent/src/application-holds.ts`), and automatic passes and plain `--run` retries refuse a run whose submission was approved (`packages/agent/src/automatic-retry.ts`).
Details: `docs/technical/06-job-posting-model/435-receipt-confirmed-submissions.md`.

Regressions: the Track 189 cases in `pnpm test:agent:mail:local` (`testing-harness/agent/mail-watch.integration.test.ts`); the confirming case fails on the old code (revert proof), and the other-tenant, pre-attempt, account-created, verify-your-email, job-alert, started-an-application, incomplete, interest-only, and next-line-punctuation cases guard the widening.
The Track 189 case in `pnpm test:agent:retry` (`testing-harness/agent/automatic-retry.integration.test.ts`) guards the hold: the navigation-error note after an approved Workday submit is held as a possible submission and a plain retry skips it; it passes on the old code too.

Harness impact: new reusable scenarios in existing suites (Workday's tenant-sender "Thank You for Your Application!" receipt and its non-receipt neighbours; the navigation-error possible submission); no new command, so `testing-harness/manifest.mjs` is unchanged.
Not automatable: the real Gmail mailbox (the rest of the real body, its real MIME parts and size).

fixture: modelled (shape from a real receipt, 2026-12-06)

Not resolved until a live check confirms the real receipt: `pnpm mail:scan --profile real --receipt <run id>` reads "confirmed", or the next pipeline pass's `Receipts:` line marks NCR Voyix submitted.
Confirmed live 2026-12-06: after the merge of Track 189 (<run id>), the real watcher's receipt pass marked NCR Voyix job <run id> (run <run id>) SUBMITTED from its Workday "Thank You for Your Application!" receipt (application_receipt_checks result confirmed, checked 2026-12-06T18:38:30Z; job SUBMITTED at 18:38:35Z), and the later `pnpm mail:scan --profile real --receipt <run id>` printed "No pending submission hold for that run." because the hold had already been cleared.
Not verified (no mailbox access): whether the rest of the real body holds a `NON_RECEIPT` phrase (for example "complete your application" or "verify your email"), which would still reject it.
Watcher note: the receipt arrived at 16:37:00Z while the run was still submitting (it failed at 16:37:03Z and was held at 16:37:28Z), so the Gmail watcher could not match it on arrival; the pass check and `mail:scan --receipt` are the backstop.
Other Workday runs (real profile, read-only, 2026-12-06): <run id> is the only open Workday possible submission; the other approved Workday runs are submitted, receipt-confirmed, cancelled with their job submitted, or (MITRE <run id>) reopened on the candidate's verdict that it was not submitted, which leaves it out of the receipt check.

## Refuted causes

- The mail arrived before the attempt time. Evidence: the check's attempt time is the run's submission_approved_at 2026-12-06T16:36:19.070Z (application_receipt_checks.attempted_at, real profile, read-only), 41 s before the receipt's 16:37:00Z.
- The `<tenant>@myworkday.com` sender was not trusted or not tied to the attempt. Evidence: `providerSender` trusts `myworkday.com` for the run's ats_kind `workday`, and the plausible filter ties the sender's local part `ncr` to `atsTenant` of `ncr.wd1.myworkdayjobs.com` (`ncr`); the Track 189 fixture with a 3-character tenant and an empty sender name confirms once the wording is read, and fails on the old code only at `STRICT_RECEIPT` (revert proof).
- The space in "Software Engineer Intern ." broke the title match. Evidence: `words()` turns every non-alphanumeric run into one space, so it reads "software engineer intern"; the Track 189 fixture keeps the space and confirms.
- The run was not held as a possible submission, so the check skipped it. Evidence: the real profile's hold run:<run id> is active with reason possible-submission (2026-12-06T16:37:28Z), and the check recorded "absent" for it rather than "No pending submission hold for that run.".
- The body was too large and read as truncated. Evidence: a truncated body read records "truncated" before the rules run (`scanForReceipts`), and the manager's check recorded "absent"; the whole message is about 25.9 KB, under the 64 KiB `BODY_BYTES`.
- The match was ambiguous with the job's earlier run. Evidence: the earlier run <run id> is cancelled with no submission approval and no hold, so `listApplicationReceiptAttempts` leaves it out, and an ambiguous match records "ambiguous", not "absent".
