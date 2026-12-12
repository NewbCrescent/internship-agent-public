# A Workday upload status held by code since fixed stayed on the board as a new withheld fault

Found through board blocker b7e878b726f ("fault|withheld 3c56bb251ade") on 2026-12-12, claimed as Track 231, after Track 226 (<run id>) fixed the reader.

Cause: Arkansas Blue Cross run <run id> (job <run id>) started 10:08:29Z and stopped 10:09:56Z on My Experience, before Track 226 merged at 10:10:34Z, so the pass's old `UPLOAD_STATUS` kept the alert "Resume/CV: <file>.pdf: Successfully Uploaded!" as an error.
Its manager-owned automation-fault hold stays until a verified retry, and the board printed it as "workday: (label withheld …)" under the same key as the fixed cause, so the loop reopened a fixed cause.

## Fix (Track 231)

The scoreboard files such a pause (an upload Workday error pause whose stored text `isWorkdayUploadStatus` reads as upload status) under `UPLOAD_STATUS_FAULT_LABEL` (needs-fix, names the verified retry), never printing or hashing the file name.
The technical note is docs/technical/06-job-posting-model/416 (Track 231).

Regression: `testing-harness/agent/upload-status-fault-track231.integration.test.ts` (pipeline-scoreboard, registered through `testing-harness/manifest.d/track-231.mjs`).

Correct holds noted: run <run id> (job <run id>) and run <run id> (job <run id>) hold on the confidentiality acknowledgement and the salary requirement, the candidate's questions.

Pending live verification (the manager runs these after merge):
1. `pnpm pipeline:retry --profile real --run <run id> --verified-hold --revision 1 --recheck <run id> --reason "Track 226: Workday upload status with a colon is not an error; run <run id> started before the fix merged" --dry-run`, then without `--dry-run`.
2. `pnpm pipeline:scoreboard --profile real --no-save`: neither b7e878b726f nor the Track 231 upload-status blocker is listed.

fixture: captured 2026-12-12 (run <run id>'s stored pause and evidence.json; the file name replaced by a fictional one)

## Refuted causes

- Track 226's fix did not work live. Evidence: run <run id> (job <run id>, created 10:29Z, after the merge) passed My Experience and paused only on Application Questions 1 of 2.
- The retried run <run id> carries the withheld fault. Evidence: its open pauses are the confidentiality acknowledgement and salary questions, and its hold is candidate-owned (candidate-question).
- The stored label has a shape today's reader still misses (a "Resume/CV: " prefix before the file name). Evidence: isWorkdayUploadStatus accepts "Resume/CV: <file>.pdf: Successfully Uploaded!" (testing-harness/browser-worker/saved-answers-unused-track226.test.ts).
- A saved candidate value hid a different stop. Evidence: run <run id>'s only open pause is the upload alert, and its evidence.json (outcome workday-errors) lists only the upload field with the success text.
- The upload failed. Evidence: the alert reads Successfully Uploaded!
