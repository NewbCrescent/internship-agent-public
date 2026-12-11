# Auto-submitted runs went out without a resume upload

Found 2026-12-08 (Track 209) from the real workspace's submitted runs.
Run ids are the runs' first eight characters; resume files are named by their base-resume id, never by file name.

## Evidence

Read read-only on 2026-12-08 from the real database and the run artifacts under `data/profiles/real/applications`; nothing was written.
Exactly three non-Handshake runs are `submitted` with no resume decision (no `upload` with a variant or base-resume basis); every other submitted or awaiting-approval run has one, and Handshake <run id> keeps an attached resume.
All three were approved by the auto-submit policy (timeline "Submission approved automatically by your auto-submit policy") and confirmed by a receipt email.

- Samsung <run id> (Workday, sec.wd3; job <run id>; policy approval 2026-12-04T04:39Z): My Experience recorded two `skip` decisions on `My Experience::formField-` ("Optional upload left empty; the agent attaches only your resume and transcript.") and no upload on any step, as on all 15 earlier cancelled runs of the posting.
No capture shows an attached resume, so it most likely went out with no resume; this cannot be proven read-only (no DOM capture of My Experience).
- Corvane <run id> (Oracle Candidate Experience, ibwujb; job <run id>; policy approval 2026-12-05T02:14Z): its only file decision is a skip of `attachment-upload-4` ("upload cover letter").
Its own stop evidence (2026-12-03T21:49Z) and that of <run id>, <run id>, <run id>, <run id>, and <run id> show, under "Supporting Documents and URLs", a file name line, then `REMOVE RESUME`, then `Drop Cover Letter Here` / `or` / `Upload Cover Letter`: Oracle kept the resume run <run id> uploaded on 2026-11-29 (base resume <run id>) and showed no resume input.
It most likely went out with that file, which was the current upload at the time (<run id> was superseded only at 2026-12-05T06:19Z).
- Lazard <run id> (Oracle Candidate Experience, icbpjb; job <run id>; policy approval 2026-12-07T15:04Z): its file decisions are skips of "upload cover letter" and "upload attachment".
The preceding run <run id> on the same posting (stop evidence 2026-12-07T12:05Z) shows the same attached file and `REMOVE RESUME` (uploaded by run <run id> on 2026-12-03); that file is base resume <run id>, superseded on 2026-12-05 by <run id>, so Lazard most likely received the superseded resume.
<run id> itself has no capture of its form.

fixture: modelled (Oracle's attachments block was read from captured body text only; its DOM was never captured)

## Cause

1. `autoSubmitBlockers` (`packages/domain/src/submission-mode.ts`) never checked that the resume was on the form, so a run whose upload slots were all skipped as optional, or whose form showed no resume input because the site already showed an attached file, was clean.
2. On Oracle Candidate Experience a returning candidate's form shows the resume uploaded earlier as a file name with a "Remove Resume" button and no resume input; nothing read it, so the run recorded no resume decision and never checked that the attached file was the current upload (Lazard: a superseded file).
The same thing put a fresh Oracle run that uploaded the resume at fill into the submit-time form-changed hold, because its resume input was gone on the later load (Lazard <run id>'s `attachment-upload-2` absent).
3. Workday (Samsung): two generic optional drops of unknown section; Track 207's rule picks neither, so both are skipped.
Not fixed here beyond the blocker, which now holds such a run instead of submitting it.

## Fix (Track 209, awaiting live confirmation)

`autoSubmitBlockers` adds `RESUME_MISSING_BLOCKER` when the run read an upload slot but has no resume of the candidate's on the form (`readUploadSlot`, `resumeOnForm`); the scoreboard files it as `needs-fix`.
`oracleAttachedResumeFromText` (`packages/browser/src/ats/oracle-apply.ts`) reads the attached file name, and `packages/agent/src/oracle-attached-resume.ts` settles it on every load of a one-page Oracle run: the current upload's file name is kept as the resume, another file is kept with an open upload pause for the candidate, a run's own upload shown attached in place of its input becomes the attached copy, and a submit whose resume is no longer on the form or whose attached file is not the current upload is held before the click.
The auto-submit sentence of `AGENTS.md` names the invariant.
Details: `docs/technical/09-resumes-and-browser-sessions/083-the-resume-must-be-on-the-form-track-209.md`.

## Regression

- `testing-harness/domain/submission-mode.test.ts`, "Track 209: no automatic submit without the resume on the form" (`pnpm test:domain`).
- `testing-harness/browser-worker/ats-classification.test.ts`, "Track 209: the resume Oracle shows attached" (`pnpm test:browser-worker:fast`).
- `testing-harness/browser-worker/run-lifecycle.integration.test.ts`, "Track 209: the resume on Oracle's form" (`pnpm test:browser-worker:local`).
- `testing-harness/agent/pipeline-scoreboard.integration.test.ts`, the Track 209 category case (`pnpm test:agent:scoreboard`).

Not verified live.
This file stays in `bugs/open/` until a live Oracle run on a tenant showing the current resume attached is kept and submitted; a follow-up run then moves it with `git mv` to `bugs/resolved/`.

## Refuted causes

- Corvane's posting form never had a resume input (`bugs/open/oracle-runs-saved-before-track-146-stayed-held-as-form-changed-because-their-renumbered-ids-were-never-re-keyed.md`). Evidence: stop evidence of <run id>, <run id>, <run id>, <run id>, <run id> and <run id> shows the attached file and REMOVE RESUME under Supporting Documents (real data, read-only, 2026-12-08).
- The Oracle resume slot was read as an optional generic upload and skipped. Evidence: <run id>'s and <run id>'s only file decisions are the cover-letter and attachment slots; the resume block showed an attached file, not an input.
