# Salary questions the saved salary rule answers were held

Found 2026-12-04 (Track 159, from the board's blocker b765a02468e, "missing fact: salary_expectation", which held 7 applications).
Run ids are the held runs' first eight characters; no saved value, chosen option, or rule text is recorded here.
The candidate has a saved salary rule (the posting's stated pay as an hourly figure), and the board's "missing fact" label named the pause's suggested key, not an unsaved fact.

Causes:
1. Mom's Meals <run id> and <run id> (Lever, "What hourly wage are you seeking for an internship?", a text box): the posting's job_compensation row had period STIPEND and no amount, falsely extracted from "We are not currently offering a housing stipend or relocation assistance".
`postingPayAnswer` (`packages/domain/src/standard-answers.ts`) treated that row as stated pay, could not convert it, and held the text box instead of using the rule's no-pay fallback.
2. Sonatype <run id> (Lever, "The hourly rate for our 2027 internship program is $30.00. If selected, will you accept this rate?", a Yes/No list): the mapper's advertised-range comfort pattern needs "advertised", "posted", or similar wording, so the question was mapped to `salary_expectation`, which answers only text and number fields, instead of to `salary_expectation_rule`.
3. General Dynamics Information Technology <run id> (Workday, "If you have specific salary expectations, please list below. If not, enter "none".", a text area): the mapper read the question as a negated statement (no question mark, no yes/no or wh lead, and "not" in "If not, enter none") and returned AMBIGUOUS, so the salary text box was never mapped.

Fix (Track 159): a posting pay row with no amount counts as no stated pay, so a text box gets the rule's no-pay fallback and a number box still holds (`postingPayAnswer`).
An employer-stated rate asked as an accept Yes/No list maps to `salary_expectation_rule` like the advertised-range comfort question (`STATED_RATE_ACCEPT`, `packages/agent/src/standard-question-mapper.ts`).
"If not, enter "none"." in a salary question is read as an instruction, not a negation (`NONE_INSTRUCTION`, salary group only).
Regressions: "the salary rule" in `testing-harness/domain/standard-answers.test.ts`, the two Track 159 cases in `testing-harness/agent/question-mapper.test.ts`, and "answers the salary questions the salary rule covers (Track 159)" in `testing-harness/agent/memory-service.integration.test.ts`.

Not fixed here:
- The four salary-range lists (Stantec <run id>, Sierra Space <run id>, National Information Solutions Cooperative <run id>, and General Dynamics Information Technology <run id>'s desired salary range) need a band the rule does not give, so they are the candidate's to answer.
- The compensation extractor's housing-stipend false positive (Mom's Meals) and Sierra Space's unextracted "Pay : $31.00" are noted, not fixed.
- Every one of these runs still has other open questions, so this fix alone releases none of them.

fixture: captured 2026-12-04
The wordings and field kinds come from the pause records of runs <run id> (2026-11-28), <run id> (2026-12-03), and <run id> (2026-12-04), not from a page load, and the posting pay shapes come from job_compensation.

Live check: pending (the manager's re-check after merge).

## Refuted causes
- The saved salary rule is not applied to salary-expectation questions. Evidence: resolveStandardAnswer derives salary_expectation from salary_expectation_rule; every pause's suggestedKey is salary_expectation, and Mom's Meals' hold reason is postingPayAnswer's no-amount branch on its STIPEND row.
- The questions are mapped to a key the rule does not cover. Evidence: mapStandardQuestion maps the hourly-wage, desired-range, target-compensation, and annual-range wordings to salary_expectation, which the rule derives.
- The "missing fact" label means the candidate has no salary fact saved. Evidence: candidate_facts holds salary_expectation_rule (source user); the scoreboard names the pause's suggestedKey with heldByRule (pipeline-scoreboard.ts:322).
- The four salary-range lists are agent defects. Evidence: the coded rule answers text and number fields only, and no band follows from it (General Dynamics Information Technology's hourly range spans two annual bands; the other three postings state no pay).
