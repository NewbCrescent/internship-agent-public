# Workday's Type to Add Skills prompt never took the saved skills

fixture: modelled (from the 2026-12-05 run trace screencast of arkbluecross.wd1 run <run id> and the existing Workday prompt markup; no DOM was captured; stays open until a live run confirms)
live-confirmed: 2026-12-05 (Arkansas Blue Cross runs <run id> and <run id>)

Found 2026-12-05 (Track 174) from board blocker b2a8764da5c ("saved answer not used: type to add skills", 2 applications held only by it).
Run and job ids are their first eight characters; no saved answer, skill, or candidate value is recorded here.

Site: Workday, arkbluecross.wd1.
Held runs: <run id> (job <run id>, requisition R0013890) and <run id> (job <run id>, requisition R0013897), both paused on one open stop, `My Experience::formField-skills`, "Type to Add Skills", fieldKind `select`, no options, no multiple flag.
The two jobs are distinct postings: `applicationKeyOf` gives `workday:arkbluecross:r0013890` and `workday:arkbluecross:r0013897`.

Causes:
1. `collectWorkdayControlsIn` read the skills prompt (a `multiselectInputContainer` with no listbox button) as a `select` with no options and no `multiple` flag.
2. The planner found the saved question-memory answer (REMEMBERED_ANSWER), but `rememberedAnswerDecision` returns null for a select with no options, so the required field paused.
3. On continue, `answeredPauseDecision` also returned null for a select with no options, so the candidate's answer reopened the stop.
4. The Workday page could not enter several items into a search-and-pick prompt: `chooseOption` reaches only the how-heard prompt path and `chooseOptions` handled only checkbox groups.
5. The stop re-check (`recheckRunPauses`) rebuilt a one-field form with no `multiple` flag, so it left the stop open and the scoreboard reported the saved answer as not used.

Fix (Track 174):
- `isWorkdaySkillsFieldId`, `isTypedMultiSelectField`, `typedMultiSelectTerms`, and `typedSearchPick` in `packages/domain/src/multi-select.ts`.
- `createWorkdayPage().collectControls` marks `formField-skills` without a listbox button `multiple: true`; `chooseOptions` drives a search-and-pick prompt through `chooseWorkdayPromptItems` (`packages/browser/src/ats/workday.ts`).
- `rememberedAnswerDecision` plans a typed multi-select through `typedMultiSelectDecision` (`packages/browser/src/autofill-planner.ts`).
- `answeredPauseDecision` answers it from the candidate's answer, never from the AI pause review (`packages/agent/src/question-answers.ts`).
- `recheckRunPauses` plans a Workday skills stop recorded before Track 174 as the typed multi-select (`packages/agent/src/browser-orchestrator.ts`).

Scope: Workday's `formField-skills` only, and only where Workday marks it required; optional skills fields stay untouched.
Each saved item is searched and the result naming it is picked; an item the list does not offer is left out; a chip already shown is never clicked or removed; the field fails with "the list offered none of the saved items" only when none ended up shown.
The skills come only from the candidate's saved answer or answer to the stop; the AI review never answers this field.

Regressions (each fails on the old code):
- `pnpm test:domain` (testing-harness/domain/typed-multi-select-track174.test.ts)
- `pnpm test:browser-worker:fast` (the Track 174 block of testing-harness/browser-worker/workday.test.ts)
- `pnpm test:agent:answers` (the Track 174 block of testing-harness/agent/question-answers.test.ts)
- `pnpm test:agent:aliases:local` (the Track 174 block of testing-harness/agent/question-aliases.integration.test.ts)
- `pnpm test:browser:workday-later-pages` scenarios (m)–(p) on testing-harness/browser/fixtures/workday-skills.html

Not fixed here:
- Whether Workday's live skills search draws `promptOption` results on Enter, as the fixture models, is a live boundary.

Live confirmation (2026-12-05).
The Arkansas Blue Cross Workday runs <run id> and <run id> got past the skills field on their next live pass and stopped later, on "Application Questions 1 of 2".

## Refuted causes
- The saved answer was missing, superseded, or revoked. Evidence: candidate_question_answers <run id> is current (superseded_at and revoked_at null) and its key "type to add skills" is the pause label's normalized key (read-only query, 2026-12-05).
- The skills field is a listbox or checkbox group the Track 111 multi-select code already drives. Evidence: run traces of <run id> (2026-12-05T01:50Z) and <run id> (01:56Z) found no listbox button in formField-skills, the pauses record fieldKind select with no options, and the screencast shows a search-and-pick prompt.
- The continue never reached My Experience after the candidate's answers. Evidence: the same traces show the walk filling My Experience's work and education rows, the resume, and LinkedIn while taking no action on formField-skills.
- The two Arkansas Blue Cross jobs are one posting listed twice. Evidence: requisitions R0013890 and R0013897; applicationKeyOf gives workday:arkbluecross:r0013890 and workday:arkbluecross:r0013897.
