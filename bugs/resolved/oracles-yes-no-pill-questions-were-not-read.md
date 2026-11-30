# Oracle's Yes/No pill questions were not read

On 2026-11-29, after Tracks 103–105, Corvane's run <run id> (job <run id>,
Oracle CE ibwujb tenant, a one-page section with Supporting Documents,
Contact, Address, Application Questions, Disability, Diversity, and
E-Signature blocks) was auto-approved at 10:43Z. The submit click got
Oracle's own validation summary, "You have 5 issues that need to be fixed
before you can submit your application. This info is required. (1 out of 5
issues)…", and nothing was sent. The five required questions left empty are
Oracle "pill" button groups (two buttons, "Yes" and "No", under the question
label), worded on the page as "Are you currently employed by Fortive or one
of Fortive's operating companies?", "Are you, or have you been in the last 2
years, a "Covered DoD official"?", "Are you 18 years of age or older?", "Are
you currently legally authorized to work in the United States?", and "Do you
now or will you in the future require sponsorship for a work visa?". The
contact block's optional Title list uses the same widget.

Cause: Oracle's public CE bundle 2607.26 draws a `cx-select-form-element`
with at most ten options and no LOV as the Preact component
`cx-select-pills`: `ul.cx-select-pills-container[role=radiogroup] >
li[role=presentation] > button.cx-select-pill-section[role=radio]
[aria-checked]`, with no native input, under a `form-element-label` whose
required asterisk is drawn by CSS (`input-row__label--required` and an empty
`input-row__label--required-star` span), so the captured text shows no "*".
`collectControlsIn` (`packages/browser/src/handshake-executor.ts`) pushed the
pill buttons as button controls, which recognition drops, so the planner had
nothing to fill or pause on, `autoSubmitBlockers` found the run clean, and
Oracle refused the click. `readInvalidFieldsIn` read only `aria-invalid`
controls and generic error elements, so Oracle's `input-row--invalid` rows
were missed: the evidence named no invalid field, and the run failed as a
possible submission.

Fix (Track 106):

- `packages/browser/src/handshake-executor.ts`: a single-choice pill list is
  read as one radio question (`oracle-choice-<Oracle element id>`: the row's
  label, required from the label's class or star, the buttons' texts as
  options, the chosen one as its value), and its choice clicks the one
  matching pill once only when it is not already chosen and reads it back
  (`chooseOraclePill`); a required Oracle question whose row holds no control
  the agent reads becomes an `unread-question-<tag>` field; Oracle's
  `input-row--invalid` rows with their "This info is required." notes are
  invalid fields, so a refused Oracle submit is held as field errors
  (paused, approval withdrawn, a pause per question), not failed.
- `packages/browser/src/form-recognition.ts`: `ORACLE_CHOICE_ID_PREFIX`,
  `UNREAD_QUESTION_ID_PREFIX`, `isUnreadQuestion`.
- `packages/browser/src/autofill-planner.ts`: an unread question always
  pauses (`unreadQuestionPause`), so auto-submit is blocked.
- `packages/browser/src/ats/oracle-apply.ts`: `countOracleFormControlsIn`
  counts pill buttons and reads zero while a pill list is still being drawn,
  so the section is read once its buttons exist.
- `packages/agent/src/unsubmitted-evidence.ts`: Oracle's validation summary
  after the click, on the run's own job's section page with its Submit still
  shown and no confirmation, is noncompletion evidence
  (`oracle-validation-evidence`) for `pnpm pipeline:retry --reopen-unsubmitted`.

The mapping is unchanged: 18+, work authorization, and sponsorship are
answered from saved facts; the current-employment and Covered DoD questions
are statements of fact that stay with the candidate.

Regressions: (21)–(23) of `pnpm test:browser:oracle-apply`, the Track 106
tests in `pnpm test:browser-worker:fast` and `pnpm test:agent:retry`, and the
mapper guard in `pnpm test:agent`.

fixture: modelled (question texts and layout captured 2026-11-29 from run <run id>'s submit evidence and screenshot; pill, label, and row markup derived from Oracle's public CE bundle 2607.26; pill CSS from the tenant's public stylesheet 2607.26)

Stays open until a live Oracle run fills such pills.

Confirmed live 2026-11-29 (Track 107, read-only real database): after Track 106, Corvane <run id> (job <run id>, 12:32Z pass) read the five pill questions as `oracle-choice-…` radio questions, chose the 18-or-older, work-authorization, and sponsorship pills from saved facts, skipped the optional Title list, and paused only on the current-Fortive-employment and Covered DoD official statements of fact, which stay with the candidate (`pnpm run:questions --run <run id> --profile real`).

## Refuted causes

- The questions were read and skipped as optional, or answered and not kept. Evidence: run <run id>'s 28 stored decisions name none of the five questions nor Title (ids go from firstName-24 to middleNames-26), and its submit evidence (2026-11-29T10-44-11-388Z) lists no invalid field.
- Oracle draws these questions as native radios (radio-form-element), which the agent already reads. Evidence: Oracle's public CE bundle 2607.26 draws a cx-select-form-element with at most ten options and no LOV as the cx-select-pills component (ul[role=radiogroup] of button[role=radio], no input), and run <run id>'s screenshot shows pill buttons; native radios on other tenants (run <run id>) are read as radio questions.
