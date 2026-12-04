# A Workday error pause on the signature date left an answered run with no way to continue

Found 2026-12-03 (Track 136, Samsung <run id>, board blocker b8eb7d0d451).
Run ids are the runs' first eight characters; no saved answer or candidate detail is recorded here.

Evidence:
- Run <run id>'s questions Q1–Q6 were answered (Q5 and Q6 settled with no answer kept), and its only open pause was Q7, the Workday error pause `Self Identify::workday-error::formField-dateSignedOn` ("Date", "The field Date is required and must have a value.").
- The pass continues only held runs the pipeline started whose every question is answered (`answeredContinueBlocker`, packages/agent `src/continued-auto-submit.ts`), so it never continued <run id>.
- The stop re-check skipped Q7 as a fault (Track 135 made `isWorkdayRequiredFieldPause` reject the signature date), so nothing could answer it, and the candidate has nothing to answer: the walk dates that box itself under `INTERNSHIP_AGENT_SIGN_ATTESTATIONS=1`.
- `pnpm run:answer --continue` (2026-12-03T08:20:56Z) stopped on Workday's sign-in, because run:answer continues with the candidate's own sign-in, not the agent's Workday account (Track 93, by design), and its message promised that "the pipeline retries this application afterwards", which never happened for a run with an open question.
- The auto-submit policy's approval at 05:38:58Z, followed by "Automatic submission failed: Workday asked for more before Review." at 05:39:56Z, would also have kept a continued run from the sweep ("its submission was already approved or attempted"), although that walk never clicked Submit.

Cause: the stop re-check skipped the Workday CC-305 signature-date error and the answered-run continuation requires every pause to be answered.

Fix (Track 136):
- `recheckRunPauses` (packages/agent `src/browser-orchestrator.ts`) settles the open CC-305 error once per run under the attestation setting when the existing planner authorizes the signature date, writing the answered pause with no answer and its run-specific marker (`signatureDateEventDetail`, packages/agent `src/pause-recheck.ts`) in the same transaction.
- `pnpm questions:recheck` prints this as `Q<n> signature_date` with its own count line.
- A later eligible pipeline pass can continue with the existing Workday account gate (Track 93) and the walk can enter the current date again.
- The earlier approval still keeps this run out of the automatic-submission sweep (Track 147 lets the sweep approve it again once that approval is proven unsubmitted: bugs/open/an-earlier-auto-submit-approval-whose-workday-walk-stopped-before-review-kept-the-run-from-the-sweep.md).
- After a Workday sign-in stop, `pnpm run:answer` describes conditional continuation with auto-apply enabled or gives instructions for the candidate to continue after Open sign-in.

Regressions: the Track 136 cases in `pnpm test:agent:continued`, the Track 136 case in `pnpm test:domain` (`testing-harness/domain/question-answer-memory.test.ts`), and the Track 136 assertion in `pnpm test:browser-worker:local` (`testing-harness/browser-worker/run-lifecycle.integration.test.ts`).

fixture: modelled (synthetic run rows shaped like <run id>'s pause record and timeline, 2026-12-03; no page involved)

Resolved once a pass continues Samsung <run id> to Review after `pnpm questions:recheck --apply`.

Resolved 2026-12-03 (live): after <run id>'s renewed date pause was settled under date entry 2 (21:36:25.130Z), the 21:45Z pass continued <run id> with the existing Workday account (signed in 21:46:46.838Z) to Review (awaiting approval at 21:47:35.550Z; pass log 21:51:12.587Z), and Member Solutions <run id>, settled the same way at 21:36:25.256Z, was continued, approved by the policy, and recorded submitted at 21:49:13.086Z.

Live follow-up (2026-12-03): <run id> recorded its settlement at 12:34:22.982Z, and the scheduled pass continued with the existing Workday account. Workday refused to save Self Identify and flagged `formField-dateSignedOn` as required again (workday-errors capture at 12:36:57.457Z). The once-per-run guard left the renewed Date pause open, and the run did not reach Review. The screenshot and action trace were saved. The page closed without a separate stop-region capture or a DOM snapshot of the date container.

Track 143: the renewed refusal's cause is the walk's date entry, which left the box before Workday drew the year (bugs/open/a-retyped-workday-signature-date-was-refused-on-a-revisited-cc-305-step.md). The settlement marker now names the date entry (`SIGNATURE_DATE_ENTRY_REVISION` 2), so `pnpm questions:recheck --apply` can settle <run id>'s renewed pause once more, and still only once per entry. Regression: the Track 143 case in `pnpm test:agent:continued`.

## Refuted causes
- A job timeline marker keyed by the display label and timestamp identifies one run's settlement. Evidence: the continued-auto-submit suite's run isolation and renewed refusal regressions reproduce a blocked older run and a repeated settlement after label drift on round-one code.
- Separate writes preserve the pause and marker together. Evidence: the continued-auto-submit suite's rollback regression reproduces an answered pause without a marker when the timeline insert is rejected on round-one code.
- Eligibility guarantees the next pass will continue after sign-in. Evidence: the continued-auto-submit suite's sign-in guidance regression reproduces that claim with auto-apply unset on round-one code.
- A renewed signature-date refusal on a settled run needs the candidate. Evidence: the <run id> and <run id> traces show the walk's own early leave caused it (see bugs/open/a-retyped-workday-signature-date-was-refused-on-a-revisited-cc-305-step.md).
