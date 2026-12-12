# Workday's upload status with a colon after the file name was read as an error

Found through board blocker b7e878b726f on 2026-12-12: Arkansas Blue Cross Workday run <run id> held on a single Workday error pause on the resume upload (My Experience), whose text was "Resume/CV: <file>.pdf: Successfully Uploaded!" (the file name, which holds the candidate's name, replaced by a placeholder).

Cause: `isWorkdayUploadStatus` (`packages/browser/src/ats/workday.ts`, `UPLOAD_STATUS`) accepted "<file> successfully uploaded" but not a colon after the file extension, so `readWorkdayErrors` kept Workday's upload-success alert as a field error and the step counted as not saved.
Same class as bugs/resolved/workdays-resume-upload-status-was-read-as-an-error-and-save-ran-before-the.md, with a new text shape.

## Fix (Track 226)

`UPLOAD_STATUS` accepts an optional colon after the file extension; failures ("resume.pdf: upload failed", "Your document can't be uploaded.") and the required-field error are still errors.
The technical note is docs/technical/06-job-posting-model/361 (Track 226).

Regression: `testing-harness/browser-worker/saved-answers-unused-track226.test.ts` (browser-worker-contracts, registered through `testing-harness/manifest.d/track-226.mjs`).

Pending live verification (the manager runs these after merge):
1. `pnpm pipeline:retry --profile real --job <run id> --verified-hold --revision 1 --recheck <merge-hash> --reason "Track 226: Workday upload status with a colon is not an error" --dry-run`, then without `--dry-run`.
2. `pnpm pipeline:scoreboard --profile real --no-save`: b7e878b726f is gone.

fixture: captured 2026-12-12 (the stored pause text; the file name replaced by a placeholder)

## Refuted causes

- A saved candidate value hid a different stop, as with Track 213's withheld labels. Evidence: run <run id>'s only open pause is the Workday error pause on the resume upload; its text is the upload-success alert with the file name, which holds the candidate's name.
- The upload failed or never finished. Evidence: the alert reads Successfully Uploaded! and the run's decision uploaded the base resume.
