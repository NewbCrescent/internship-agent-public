# Ashby's education history dates were read unlabeled and Still Student? waited

Held Ashby runs paused on 16 "Unlabeled select control N" questions and a "Still Student?" box: Amplify <run id>, ibotta <run id> and <run id>, and Allen Control Systems <run id> and <run id> (board blockers bcf6aedd853 and b483783e625).
Cause: Ashby's Education History entry draws its Start Date and End Date as pairs of month and year lists ("Month..." plus twelve months, "Year..." plus years) with no id, name, or label; the label walk stopped at the ancestor holding the partner list, so each list read unlabeled and paused.
The End Date year list stops at 2027, before the candidate's graduation year, and nothing ticked "Still Student?" (`_systemfield_education_history-isCurrent`) for a current student.
Fix (Track 83): a month or year list with no label takes its date's label plus the part, prefixed "Education " inside the education history entry ("Education Start Date month") (`datePartLabel` in `packages/browser/src/handshake-executor.ts`); the planner answers those lists like Greenhouse's education dates, ticks "Still Student?" while the graduation date is ahead, and leaves the End Date month and year empty when that box is on the form and the year list lacks the graduation year (`educationDecision` and `withEducationFormFlags` in `packages/browser/src/autofill-planner.ts`).
Regression: `pnpm test:browser:greenhouse` (fixture `testing-harness/browser/fixtures/ashby-education-history.html`) and `pnpm test:agent` (`testing-harness/agent/held-question-corpus-track83.test.ts`).
fixture: modelled (from the body text order of a real Ashby run's trace and the stored ids; the structure around the lists is not captured).
live-confirmed: 2026-12-04 (Allen <run id>, Amplify <run id>, ibotta <run id>)
If Ashby still requires the End Date after "Still Student?" is ticked, the submit returns field errors and the run pauses; no wrong value is chosen.
Live confirmation: Track 154 (2026-12-04) found that the board blocker "ashby: unlabeled select control" (Amplify, ibotta) held only runs created before Track 83 reached auto-submit (merge <run id>, 2026-11-28T10:13Z).
No run created after that merge has paused on an "Unlabeled select control" (0 in 201 Ashby runs).
Allen Control Systems run <run id> (2026-11-29) filled the education dates and the Still Student box, was approved by the auto-submit policy, and its submit evidence shows no invalid fields (only a reCAPTCHA image challenge after the click stopped it).
After the retries on 2026-12-04, Amplify run <run id> and ibotta run <run id> (ibotta's End-Date-only layout) recorded no unlabeled pause.

## Refuted causes

- Today's code still reads Ashby's education month/year lists unlabeled. Evidence: 0 "Unlabeled select control" pauses in 201 Ashby runs created after 2026-11-28T10:13Z; Allen <run id> and Amplify <run id> chose the dates; ibotta <run id> had no unlabeled pause.
