# An earlier auto-submit approval whose Workday walk stopped before Review kept the run from the sweep

Found 2026-12-03 (Track 147, Samsung <run id>, board blocker b41161a3443).
Run ids are the runs' first eight characters; no saved answer or candidate detail is recorded here.

Evidence:
- The auto-submit policy approved <run id> at 2026-12-03T05:38:58.406Z, the only "Submission approved…" event on its job.
- Its submit walk never reached Review: the workday-errors capture of 05:39:53.526Z was taken on Self Identify ("current step 5 of 6"), records "Workday could not save Self Identify." with one invalid field (`formField-dateSignedOn`), and shows no confirmation text, alert, or challenge.
- The pipeline then logged "Automatic submission failed: Workday asked for more before Review. Answer the new questions, continue the run, and approve again." (05:39:56.114Z); `submitBrowserRun` throws that only when the Workday walk returned without the outcome "submitted", and `walkWorkdayApplication` clicks Submit only on the Review step, so no Submit was clicked.
- The job has no post-submit evidence, no SUBMITTED event, no possible-submission note or hold, and no receipt check, and the run's submit approval was withdrawn (`submission_approved_at` is null).
- After Track 143 the 21:45Z pass continued <run id> to Review (awaiting approval at 21:47:35.550Z), but the sweep (`continuedAutoSubmitBlocker`, packages/agent `src/continued-auto-submit.ts`) refused it with "its submission was already approved or attempted, so it is never submitted again automatically." because a policy approval was logged since the run was created; Member Solutions <run id>, with no earlier approval, was submitted in the same pass.

Cause: the sweep treated every earlier policy approval as a possible submission, including one whose Workday walk is recorded as stopping before Review.

Fix (Track 147): `workdayApprovalsNeverSubmitted` (packages/agent `src/continued-auto-submit.ts`) lets the sweep take a run past its earlier policy approvals only when every one of them (at most `WORKDAY_REAPPROVAL_LIMIT`, 2) is proven never to have submitted: the run is a Workday run (its URL and confirmed kind) back at Review with no standing approval; each approval is followed by Workday's pre-Review failure note and no other submit outcome (no other failure, possible-submission note, post-submit evidence event, or SUBMITTED event); a `workday-errors` capture of the same Workday job, taken after the approval and by the note, names a step other than Review and shows no confirmation or challenge; every capture since the approval is a Workday stop; and the run was updated after the note (a continue back to Review). Every other sweep check (`autoSubmitBlockers`, so never SmartRecruiters; post-submit evidence; confirmed receipt; possible-submission hold; package; labels; verdict) and `submitAutomatically`'s target, AI fit, company cap, graduation profile, and daily cap still apply, and the new approval is logged as the policy's.
Regressions: the Track 147 cases in `pnpm test:agent:continued` (`testing-harness/agent/continued-auto-submit.integration.test.ts`), including an end-to-end pass on an in-memory Workday flow that submits exactly once.

fixture: modelled (synthetic run rows, timeline, and workday-errors captures shaped like <run id>'s 2026-12-03 record, and an in-memory Workday flow; no page captured)

Resolved once a pass approves <run id> again under the policy and Workday's confirmation is recorded.

## Refuted causes
- An open pause or another `autoSubmitBlockers` reason holds <run id>. Evidence: its seven pauses are answered, none is a safeguard, no decision is a voice draft, and its four kept values carry `SITE_VALUE_KEPT_REASON` (real profile, read 2026-12-03).
- Its evidence reads as a possible submission. Evidence: its three captures (2026-11-30T20:01:30Z, 2026-12-03T05:39:53Z, 12:36:57Z) are all `workday-errors`, which `mayHaveSubmitted` does not count, and its only active hold is the candidate `approval` hold (21:49:30.538Z).
- Another run, the package, or the labels hold it. Evidence: every other run of the job is cancelled, its package is current, verified, and unblocked, and its 16 requirement labels are all MODEL.
