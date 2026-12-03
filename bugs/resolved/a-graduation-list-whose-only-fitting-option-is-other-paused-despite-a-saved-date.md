# A graduation list whose only fitting option is Other paused despite a saved date

Verkada (Greenhouse run <run id>, on the transcript graduation profile because the form asks for two transcripts) asked "When do you graduate?" with "Sept - Dec 2027 | Jan - April 2028 | May - Aug 2028 | Sept - Dec 2028 | Other".
The run's graduation date lies after every offered term, so "Other" is the one truthful option, but `factOption` had no rule for it and Track 124's `graduationOptionsMiss` held the question by rule for the candidate.

Fix (Track 141, `packages/domain/src/fact-options.ts`): `graduationOtherOption` picks the one bare "Other" of a list whose every other option (apart from a prompt row) reads as months (a term, a bare year, or a month-year range) and leaves out the saved date; `factOption` uses it after the term, range, and month rules and before the closest-date rule.
It stays null when another option does not read, fewer than two read, a term holds the date, or there is not exactly one bare "Other" ("Other (please specify)" does not count).
Regressions: `testing-harness/domain/saved-fact-reuse-track141.test.ts`, `testing-harness/browser-worker/saved-fact-reuse-track141.test.ts`, and the stop re-check case in `testing-harness/agent/saved-fact-reuse-track141.integration.test.ts`.

fixture: captured 2026-12-03 (stored pause options)

## Earlier decision revised

Track 96 never picked "Other" for a graduation date no listed term holds.
Track 141 narrows that: when every other option is a readable term and none holds the saved date, "Other" restates exactly what the saved date says, so it is chosen; "Already graduated" is still never picked, and the Track 89 and Track 124 tests were updated to say so.

## Refuted causes

- The run used the wrong graduation profile. Evidence: run <run id>'s decisions upload two transcripts, so the transcript profile (2029) is the company's one graduation profile, as Track 124 recorded.
- Choosing Other would state something the saved answer does not (Track 96). Evidence: graduationOtherOption only fires when every non-Other option reads as months and leaves out the saved date (the Track 141 domain test cases).
