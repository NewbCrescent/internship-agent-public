# Workday's My Experience steps with two file drops held on the resume upload

Found 2026-12-08 (Track 207, auto-fix loop) from the real workspace's held runs.

## Evidence

Four Workday runs wait on My Experience with the pause `{"fieldId":"My Experience::formField-","label":"Upload a file (5MB max)","upload":true,"fieldKind":"file"}` ("asks for a document the agent does not upload"): GDIT <run id> (2026-11-30), Proofpoint <run id> and <run id> (2026-12-02), and Camping World <run id> (2026-12-05).
Each run records two decisions for the same id `My Experience::formField-`: a pause on a required upload and a skip ("Optional upload left empty") on an optional one, so My Experience drew two file drops in `formField-` containers with an empty suffix.
None of the four runs records an upload on any step, and none records an upload labelled as the resume.
Earlier runs on the same GDIT and Camping World postings (2026-11-28 to 2026-11-29) recorded the same pair, while runs on another GDIT posting (<run id>, <run id>) read one drop and uploaded the resume, so the second drop is asked for by the posting.
Samsung and Jabil runs record two optional drops, both left empty (29 runs); Samsung run <run id> was submitted on 2026-11-30 with no upload on any step.
<run id> also waits on its Education Degree.

fixture: modelled (no DOM of these steps was captured and the run traces hold no page snapshots; the drops' section headings and markup are assumed from Workday's usual My Experience layout)

## Cause

The 2026-11-25 rule (`markWorkdayResumeUpload`, `packages/browser/src/ats/workday.ts`) makes the one My Experience upload with generic wording the resume upload, and leaves two generic uploads as read.
The collector (`collectWorkdayControlsIn`) reads only a `formField-` container's own label, so both drops read as generic wording (the second drop's label is inferred: the rule relabels a lone generic drop, and it relabelled neither), and the section heading that says which drop is the resume never reached the field.
Both drops also had the same id, `formField-`: `applyDecisions` keys fields by id (the last one wins) and the adapter took the first container holding a file input, so even a right choice of the second drop would have uploaded into the first.

## Fix (Track 207, awaiting live confirmation)

The collector reads each file drop's section heading (the nearest enclosing labelled group, region, section, or fieldset, else the nearest heading before the drop with no control, button, or field between them) and gives the second and later drops that share one container id the id `<id>~<n>`, written to the container as `data-ia-upload`; the adapter finds such a drop by that tag, and Workday's errors inside it name that id.
On My Experience, when no upload is already labelled as the resume, the first generic drop whose section heading names the resume is the resume upload; otherwise, when no earlier step of the run uploaded the resume, the one generic drop whose section is unknown is.
A drop whose section names another document (cover letter, transcript, portfolio, additional documents and the like) is never the resume, and every drop not chosen is left as read: a required one pauses and an optional one stays empty.
Generic upload wording also covers "or drag files here" and "Select files".
With two or more file drops on the page, replacing an attached resume deletes only the files listed in the resume drop.

## Regression

The Track 207 cases in `testing-harness/browser-worker/workday.test.ts` (`pnpm test:browser-worker:fast`) and the `?drops=resume-first|other-first|bare` scenarios of `testing-harness/browser/fixture-run.ts` (`pnpm test:browser:fixture`); the resume-first and other-first scenarios fail on the code before Track 207.

Not verified live: the four tenants' markup.
This file stays in `bugs/open/` until the manager's live retry (`pnpm pipeline:retry --profile real --run <run id> <run id> <run id> <run id> --reason "…" --dry-run`, then without `--dry-run`) shows a fresh run uploading the resume into one of the two drops; a follow-up run then moves it with `git mv` to `bugs/resolved/`.

## Refuted causes

- The run had already uploaded the resume elsewhere, so the drop was left alone. Evidence: no upload decision on any step of <run id>, <run id>, <run id>, or <run id> (real database, read-only, 2026-12-08).
- The empty `formField-` suffix alone kept the drop from being recognised. Evidence: more than 580 Workday runs with one empty-suffix drop on My Experience relabelled it and uploaded the resume, among them GDIT <run id> and <run id> on another posting (real database, read-only, 2026-12-08); the suffix only made the two drops share one id.
- The step was not read as My Experience. Evidence: the four pauses' ids are prefixed `My Experience::`.
