# Workday error report fields that needed a value were filed as needs a fix

Found 2026-12-01 (Track 122, from the board's needs-fix blockers befeda2472a, b41e49c9200, b640d83041e, bd1bc48c975, and bbced4bc557).
Run ids are the held runs' first eight characters; no saved value, chosen option, or rule text is recorded here.

Causes:
1. Each held run (Littelfuse <run id>, Samsung <run id>, PTC <run id>, Copart <run id>, UMB <run id>) had one open pause made from Workday's error report after Save and Continue, and `classifyOpenPauses` (`packages/agent/src/application-holds.ts`) read every `::workday-error` pause as a fault, so the hold was an automation fault and the board filed it under "needs a fix" ("workday: Workday error report: …"), though each named a field the candidate can answer.
2. The pause's label was "<field label>: <Workday's text>", so the inbox, notices, digest, and `pnpm run:questions` showed Workday's long text instead of the question, and the stop re-check never looked at a Workday error pause, so Samsung's saved answer could not settle it.
3. An answer to UMB's unattributed `workday-error-1` pause filled nothing: the next walk read answers only for `workday-error::<fieldId>` pauses.

Fix (Track 122): a Workday error whose text says the field needs a value is made with the field's own label and Workday's text in its question; such pauses, new or stored in the old shapes (a clipped label included, and an unattributed pause naming its field), are the candidate's questions (`workdayRequiredFieldLabel`, packages/domain); the hold, board, inbox, `pnpm run:questions`, pass notice, and digest use the field's own label; the stop re-check may settle them from saved answers by that label (never the AI review); and an answered unattributed pause answers its field by label on the next walk.
The walker's recovery round and text read-back, which stop such reports from arising, are in the two linked bug files below and in `bugs/resolved/workdays-cc-305-date-and-disability-boxes-were-skipped-as-optional.md`.
Regressions: `testing-harness/domain/question-answer-memory.test.ts` (the five real labels), the Track 122 cases in `testing-harness/agent/pipeline-scoreboard.integration.test.ts`, `answer-inbox.integration.test.ts`, `question-aliases.integration.test.ts`, `daily-digest.integration.test.ts`, and the unattributed-pause case in `testing-harness/browser-worker/run-lifecycle.integration.test.ts`.

Not fixed here:
- PTC <run id>'s salary expectation, Copart <run id>'s desired compensation, and UMB <run id>'s relocation cities are the candidate's to answer; they now wait under "needs the candidate".
- Samsung <run id> waits for `pnpm questions:recheck --profile real --apply`; Littelfuse <run id> waits for `pnpm pipeline:retry` by the manager.

fixture: modelled (labels from the held runs' pauses of 2026-11-28 and 2026-11-30)

Resolved once a live pass shows these runs under "needs the candidate" with their own labels and an answered one continues past the step.

## Refuted causes
- The five stops were faults in the walker that the candidate could not answer. Evidence: each open pause names one field of the step (<run id> `formField-dateSignedOn`, <run id> the SGE list, <run id> and <run id> the salary boxes, <run id> the relocation-locations question by its text).
