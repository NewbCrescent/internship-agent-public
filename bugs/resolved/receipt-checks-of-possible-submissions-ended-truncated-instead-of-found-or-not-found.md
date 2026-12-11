# Receipt checks of possible submissions ended truncated instead of found or not found

Fixed in Track 212 (merge <run id>), confirmed live 2026-12-11.

Found 2026-12-11 (Track 212, board blocker bfce8f473a0 "a submit may have gone through: check for a receipt before any retry"): four possible submissions stayed held because every receipt check of them read "truncated".
Holiday World's Dover runs <run id> (job <run id>, "AI Engineer Internship (UNPAID)", attempted 2026-11-25T00:02:16.571Z) and <run id> (job <run id>, "Software Engineer Internship (UNPAID)", attempted 2026-11-25T00:11:42.504Z) read "truncated" at 2026-12-08T23:56:33.844Z.
Digital Control's Workable run <run id> (job <run id>, attempted 2026-11-28T17:46:16.542Z) and Pacific Defense's Workable run <run id> (job <run id>, attempted 2026-12-06T13:37:01.260Z) read "truncated" at 2026-12-11T09:17:13.623Z.
At that instant 46 rows of `application_receipt_checks` read "truncated" together (attempts 2026-11-28 to 2026-12-10 on Workable, Dover, Ashby, Lever, and Greenhouse: the 4 possible-submission holds and 42 failed submits held for a challenge), the signature of one pass check that marked every target truncated (real profile, read-only).
The manager's read-only Gmail search of the application inbox on 2026-12-11 for "Digital Control", "Holiday World", "Pacific Defense", holidayworld, pacificdefense, and digitalcontrol after 2026-11-15 returned no messages, so no receipt is known to exist for any of them.

Causes:
1. `scanForReceipts` (`packages/agent/src/submission-receipts.ts`) marked every unconfirmed target truncated (`truncateAll`) when more than 300 UIDs had arrived since the earliest attempt, when the mailbox returned fewer headers than asked for, or when the 100-body budget ran out, even for targets whose own messages had all been read; with 46 targets over up to 14 days of mail on shared ATS senders, one of these fired on every pass.
2. `readBody` in `gmailMailSessionFactory` (`packages/agent/src/gmail-mailbox.ts`) read a body as cut when `download().meta.expectedSize` reached the 64 KiB limit, but imapflow 2.12.1 sets `expectedSize` from a FETCH with `size: true`, the whole message's RFC822.SIZE, so any HTML or attachment mail of 64 KiB or more from a trusted sender after an attempt marked every target it was relevant to truncated, although its text part was small.
3. The Gmail session kept at most 1,000 body structures, so with more headers an older candidate's structure was dropped and its body read as cut (`{ body: "", truncated: true }`).
4. The single-run check (`catchUpSubmissionReceipt`, used by `pnpm mail:scan --receipt` and the reopen paths of `pipeline:retry`) searched only the last 14 days and recorded an older attempt as truncated before reading anything, so Holiday World's runs could never get a definite answer after 2026-12-09.
5. No truncated or unavailable result said why.

Fix (Track 212):
`scanForReceipts` reads the headers of up to 5,000 messages since the earliest attempt (250 per batch) and at most 200 bodies within 120 seconds, and stops starting bodies with less than 5 seconds left.
A UID window that cannot reach back, a header shortfall, a body budget or time limit that runs out, or a body read as cut marks truncated only the targets it left unchecked, each with the first reason; the others still end found ("confirmed") or not found ("absent").
Bodies are read with addressed headers first (Track 183), then those of the attempts with the fewest trusted-sender messages, then newest first.
`readReceiptBody` (`packages/agent/src/gmail-mailbox.ts`) never uses `expectedSize`: only a text part reaching the 256 KiB read limit or 20,000 characters counts as cut, and a structure the session no longer holds (now up to 5,000) is fetched again; each cut read gives a short reason.
`checkSubmissionReceipt` checks one run from its own attempt time whatever its age, records the result as before, and returns why a truncated or unavailable check could not finish; `pnpm mail:scan --receipt` prints that reason, and `catchUpSubmissionReceipt` keeps its signature.
`checkPendingSubmissionReceipts` lists each truncated attempt with its reason under `incomplete`, and an unreadable mailbox's `reason`; the pass log adds `; K not checked completely` and one `  receipt check incomplete <posting>: <reason>` line per such attempt.
Reasons are fixed texts (counts, times, sender domains), never an error's own text or a message's content.
The mailbox stays read-only, the receipt rules (`receiptHeaderRelevant`, `receiptHeaderAddressed`, `evaluateSubmissionReceipt`, `STRICT_RECEIPT`, `NON_RECEIPT`, `postingMatch`) are unchanged, and nothing is marked submitted without a trusted receipt or retried.
Details: `docs/technical/06-job-posting-model/430-submission-uncertainty-and-verified-retries.md` and `435-receipt-confirmed-submissions.md`.

Regressions: the Track 212 cases in `pnpm test:agent:mail:local` (`testing-harness/agent/mail-watch.integration.test.ts`), `pnpm test:agent:retry`, and `pnpm test:agent:pass`; the definite cases (350 unrelated messages after the attempt, a receipt older than 300 newer messages, an attempt older than 14 days, the 5,000-message window reaching back, a large message with a small text part, and a pass check where one attempt's messages fit while another's run past the body budget) fail on the old code, and the budget, cut-body, and window-short cases guard the bounds.

Harness impact: new reusable scenarios in existing suites; no new command, so `testing-harness/manifest.mjs` is unchanged.
Not automatable: the real Gmail mailbox (how many messages arrived since the attempts, whether Gmail IMAP returns 5,000 headers within 120 seconds, and real message sizes).

fixture: modelled (in-memory mailboxes and a fake imapflow download; no real message captured)

live-confirmed: 2026-12-11 (after merge <run id>)

Confirmed live 2026-12-11 (merge <run id>): `pnpm mail:scan --profile real --receipt <run>` printed "Receipt check: absent." for all four runs (Digital Control <run id>, Pacific Defense <run id>, Holiday World <run id> and <run id>), where before each check ended "truncated".
Not verified (no mailbox access for workers): which `truncateAll` trigger fired at the real checks, and whether Dover mails from `dover.com` (the only Dover domain `PROVIDERS` trusts).

## Refuted causes

- The 14-day window excluded Holiday World's runs at the 2026-12-08 check. Evidence: attempts 2026-11-25T00:02:16.571Z and 00:11:42.504Z are after the window start 2026-11-24T23:56:33.844Z (check time 2026-12-08T23:56:33.844Z minus 14 days; application_receipt_checks, real profile, read-only).
- A real receipt was cut at the size limit. Evidence: the manager's read-only Gmail full-text search of 2026-12-11 for "Digital Control", "Holiday World", "Pacific Defense", holidayworld, pacificdefense and digitalcontrol after 2026-11-15 returned no messages.
- The Gmail watcher wrote the truncated results. Evidence: all 46 truncated rows of 2026-12-11 share the pass check's checked_at 2026-12-11T09:17:13.623Z (real profile, read-only), one checkPendingSubmissionReceipts session.
