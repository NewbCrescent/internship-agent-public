# Workable's restored draft relabelled the resume dropzone so approved submits stopped as form-changed

Found 2026-12-06 (Track 186): Pacific Defense <run id> (Workable, `apply.workable.com/pacific-defense/j/C5EDC22A89/apply/`), run <run id>, paused (hold revision 3), was on the board as an automation fault: "the approved answers were no longer on the application form at the submit click, so nothing was clicked".

Nothing was submitted, confirmed read-only: the run is paused-needs-input, `submission_approved_at` and `confirmation_text` are empty, there are no `application_receipt_checks` rows and no post-submit evidence; the event of 2026-12-05T02:15:06Z says "Automatic submission failed: 1 answer(s) the approval covered are no longer on the application form, so nothing was clicked"; the submit load's trace (`run-traces/trace-b0cbab2b-…-2026-12-05T02-15-02-343Z.zip`) holds only newPage, goto, evaluate, queryCount, title, waitForSelector, frameElement, and getAttribute (no click, fill, or file upload, and no network POST); and in `submitBrowserRun` the absent check throws before any decision is applied or anything is clicked.
The continue of 2026-12-05T16:20Z logged "Form-changed hold kept".

Findings: Workable saves the application as a draft in the browser's localStorage (`evergreen-persistence-<shortcode>`) and restores it on every reload.
The agent's persistent profile holds one for C5EDC22A89, with keys for the contact fields, the address, a resume object (a one-day temporary link and a file name), and one custom question (key names read; values not read).
With a restored resume the drop zone's label changes from "Choose file" to "Replace file".
Reproduced read-only (headless, fresh context, a synthetic draft seeded into localStorage, the project's recognizer): the resume field reads `{"label":"resume replace file","kind":"file"}` where the run stored `{"label":"resume choose file","kind":"file","occurrence":0}`; without a draft two fresh loads give identities equal to all 11 stored ones.

Cause: a file field's identity (`packages/browser/src/field-identity.ts`) included its picker words, so `absentDecisionFields` (`packages/browser/src/handshake-executor.ts`) counted the approved upload absent once the draft was restored, and the Track 171 continue re-check (`fieldIdRemap` needs a one-to-one identity match) kept the hold.

Fix (Track 186): a file field's picker words ("choose/replace/select/upload/browse file", "drag and drop here") are left out when identities are compared (`keyLabel` in `groupKey`), so "resume choose file" and "resume replace file" are one question; stored identities keep the label as read, so runs saved before the change compare equal too.
Other kinds are unchanged, and two file fields that differ only by picker words would group together and hold the run as form-changed (fails safe).

Regressions: `pnpm test:browser-worker:fast` (the Track 186 cases in "field identities (Track 146)" in `recognition-planner.test.ts`) and `pnpm test:browser:greenhouse` (the Workable restored-draft scenario: `workable-application.html` relabels its drop zone "Replace file" when `evergreen-persistence-FIXTURE001` holds a resume, and the approved upload stays on the form, re-keys, and reaches the reloaded input).

fixture: captured 2026-12-06 (the "Replace file" label from a read-only headless load with a synthetic draft; the draft's key names read from the profile's localStorage, values not read)

Related: `bugs/open/workables-resume-input-took-a-new-id-on-every-load-so-approved-submits-stopped-as-form-changed.md` (Track 94, the resume input's per-load id).

Live confirmation pending: the manager's continue of run <run id> should log "Form-changed hold cleared…"; this bug stays in `bugs/open/` until a live Workable submit gets past the read-back.

## Refuted causes

- Workable re-rendered its radio questions with new ids. Evidence: the field id is the radio name CA_7684, and its identity (options digest of ["yes","no"]) matches on every load (two fresh read-only loads, 2026-12-06).
- The resume input's random per-load id. Evidence: Track 94's tag gives `workable-file-resume` on every load, and the stored decision names that id.
- Workable's hidden city, postcode, or country inputs were counted. Evidence: they stay unread on both loads.
- A submit happened. Evidence: no click, fill, or upload in the submit load's trace, the approval cleared, and no receipt rows or post-submit evidence.
