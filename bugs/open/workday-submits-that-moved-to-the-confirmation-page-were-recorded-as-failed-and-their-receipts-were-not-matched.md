# Workday submits that moved to the confirmation page were recorded as failed and their receipts were not matched

Found 2026-12-11 and confirmed 2026-12-12: three Workday auto-submits on 2026-12-11 ended with run status failed and the event "Automatic submission failed: page.evaluate: Execution context was destroyed, most likely because of a navigation".
They are KLA run <run id> "Software Applications Engineering Intern" (approved 21:07:09.380Z), NVIDIA run <run id> "Finance AI Engineering Intern - Summer 2027" (approved 21:08:03.507Z), and KLA run <run id> "Engineering AI Analytics for Robotics Intern" (approved 21:08:45.383Z).
The application inbox holds each employer's Workday receipt within a minute of its submit.
KLA's two receipts share one Gmail thread, come from the employer's own domain (`workday.kla.com`), have the subject "Thank you for your application!", and read "Thank you for applying to our <title> position, <requisition>" (21:07:57Z and 21:09:34Z).
NVIDIA's receipt comes from its Workday sender, has the subject "Thank you for your interest in NVIDIA", and reads "your application for the <requisition> <title> role has been received" (21:08:42Z).
Yet each run's receipt check recorded "absent" (2026-12-11T21:12:15–25Z), and `pnpm mail:scan --profile real --receipt <run>` printed "Receipt check: absent." for all three on 2026-12-12.

Evidence (run trace <run id>, read-only): the footer Submit click completed (call@9463), then the confirmation reader read the page body three times 500 ms apart while it still showed Review.
The fourth read's name-shim `page.evaluate` threw "Execution context was destroyed, most likely because of a navigation" about 2.4 s after the click, and the last screencast frame before it still shows the Review step.
Earlier real Workday confirmations were read on a new page after Submit (Candidate Home, or "Congratulations! You have successfully applied for this position. Thank you.").

Cause A: `readWorkdayConfirmation` (`packages/agent/src/browser-orchestrator.ts`) let one failed body read end the wait, and the error surfaced through `submitBrowserRun` as an ordinary failed submission, though the click had been made.
Cause B1: `STRICT_RECEIPT` (`packages/agent/src/submission-receipts.ts`) did not read "your application for … has been received" as receipt language, so NVIDIA's receipt was rejected.
Cause B2: the 3-character tenant and company key "kla" were never trusted on the employer's own domain (Track 163 and Track 198 need at least 4 characters), so mail from `workday.kla.com` was never a trusted sender.
Cause B3 (latent, found while fixing): a receipt that named another posting at the same company could confirm the only attempt there through the company-only score.

Fix (Track 224): the Workday confirmation reader keeps reading through a navigation and reads the confirmation on the page Workday moves to, and a Submit whose next page shows no readable confirmation is held as a possible submission (`SubmissionUnverified`, with post-submit evidence), never as failed.
`STRICT_RECEIPT` reads "your application for <X> has been received" (not after "once", "if", "when", and the like), a 3-character Workday tenant counts as the employer's own domain when the company has the same name, and a receipt that names a posting counts only for the attempt with that title.
Details: `docs/technical/06-job-posting-model/436-workday-submit-navigation-and-receipts-track-224.md`.

Regressions: the Track 224 cases in `pnpm test:browser-worker:local` (`run-lifecycle.integration.test.ts`: a navigation during the read then the confirmation, a page that never reads as a possible submission, and the pipeline listing it under `possibleSubmissions`), in `pnpm test:agent:mail:local` (`mail-watch.integration.test.ts`: the three receipt shapes, two receipts in one thread, a receipt for another posting), and in `pnpm test:agent:retry` (`automatic-retry.integration.test.ts`: one pass check and the single-run `mail:scan --receipt` check marking the runs submitted).
They fail on the old code; the negation, lookalike-sender, other-company, pre-attempt, and run-on-clause cases guard the widening.

Harness impact: new reusable scenarios in existing suites; no new or renamed command, so `testing-harness/manifest.mjs` is unchanged.
Not automatable: the real Gmail mailbox, the real Workday navigation timing.

fixture: modelled (receipt shapes from the manager's 2026-12-12 inbox read; Workday navigation from run trace <run id> and earlier captured confirmation text; fictional names)

Not resolved until: after merge, `pnpm mail:scan --profile real --receipt <run id>`, `… <run id>`, and `… <run id>` each print "Receipt check: confirmed." (B), and a live Workday policy submit records its confirmation or a possible submission rather than "Automatic submission failed" (A).
Not verified (no mailbox access for workers): KLA's exact From address (assumed on the `kla` registrable label, as the manager read it), and whether the rest of NVIDIA's body holds a `NON_RECEIPT` phrase.

## Refuted causes

- The runs were not held as possible submissions, so the receipt check skipped them. Evidence: holds run:<run id>, run:<run id>, run:<run id> active with reason possible-submission (real profile, read-only), and application_receipt_checks recorded "absent" for each at 2026-12-11T21:12:15–25Z.
- The receipts arrived before the attempt time. Evidence: attempted_at 21:07:09.380Z, 21:08:03.507Z, 21:08:45.383Z versus receipts 21:07:57Z, 21:08:42Z, 21:09:34Z.
- The check was cut short (truncated). Evidence: the stored results are "absent", which Track 212 records only after every trusted-sender message since the attempt was read.
- KLA's wording was not recognised. Evidence: "Thank you for your application!" and "Thank you for applying to our … position" match the pre-fix STRICT_RECEIPT and miss NON_RECEIPT (planner's node check of the module's regexes, 2026-12-11).
- The Submit click never happened (a pre-click failure). Evidence: run trace <run id> shows the footer Submit click completed (call@9463) before the failing evaluate (call@9477), which came from readWorkdayConfirmation's body read.
