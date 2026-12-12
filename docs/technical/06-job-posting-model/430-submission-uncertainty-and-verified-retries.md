**Submission uncertainty and verified retries.**
The Gmail watcher evaluates receipt evidence before general outcome filtering.
`pnpm mail:scan --receipt <run-ref>` checks one pending attempt without sending mail or Discord updates.
Since Track 212 `pnpm mail:scan --receipt` checks an attempt of any age, from its attempt time, and prints the reason after a truncated or unavailable result.
Every pipeline pass also checks each open possible submission from the last 14 days the same way (Track 85).
Since Track 221 a pass with no new mail since its last complete check records nothing, so it never refreshes a stored check's 15-minute freshness, and the reopen paths still run their own fresh check (`457-track-221-unavailable-link-cache-and-receipt-scan-skip.md`).
A pass check considers attempts from the last 14 days, and every check reads the headers of up to 5,000 messages since the attempt and at most 200 bodies within 120 seconds, using existing read-only Gmail access (Track 212).
A receipt must have explicit receipt language, an applicable trusted sender, and one matching posting and attempt after its recorded attempt time.
The trace stores only a bounded result and, for a trusted receipt, a private proof key.
A trusted receipt resolves the investigation, blocks reopening, and since Track 85 marks a possible submission's run submitted and its job SUBMITTED, with the receipt as its confirmation (`435-receipt-confirmed-submissions.md`).
`pipeline:retry --reopen-unsubmitted` still needs positive noncompletion evidence, plus a complete no-match check for the exact attempt from the last 15 minutes, which since Track 100 the command runs itself when the mailbox is set up; a submit that was never clicked needs none.
`pipeline:retry --reopen-unsubmitted --candidate-verdict not-submitted` replaces that evidence with the candidate's own verdict (the candidate's decision, 2026-11-27: "1. retry.") and runs its own fresh receipt check first; a trusted receipt still blocks the reopen.
Ambiguous, truncated and unavailable checks keep the run held.
Since Track 212 a truncated check names why it could not finish (more than 5,000 messages since the attempt, the body budget or time limit leaving that attempt's messages unread, or a message that could not be read in full), and an unavailable one why the mailbox could not be read.
A SUBMITTED record corrected with `pipeline:retry --correct-submitted --confirm` becomes a failed, unconfirmed attempt with a possible-submission hold, so it is pending for `pnpm mail:scan --receipt` like any other; `--close-unsubmitted` and `--correct-submitted` refuse a run whose receipt check is anything but `absent`.
