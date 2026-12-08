# A highest-education question telling current students to select the highest degree received was not mapped

Cooper Standard (run <run id>) asked "What is the highest degree or level of education you have completed? If currently enrolled, please select the highest degree received." as a select.
Its stored options are: Select One | None completed | Primary to 8th grade | Some high school, no diploma | High school graduate, diploma, or equivalent (GED) | Some college credit, no degree | Trade/tehcnical/vocational training | Associate degree | Bachelor's degree | Master's degree | Professional degree | Doctorate degree.
Cause: `isHighestEducationCompletedQuestion` (`packages/domain/src/candidate-facts.ts`) refused any label matching `EDUCATION_NOT_YET`, which contains "enrolled", so the label's own instruction kept the mapper (`DeterministicQuestionMapper.map`) from mapping it to highest_education_completed and the planner held it with no saved-fact link.
The AI review then suggested highest_education_completed, and `savedAnswerCheck` (`packages/agent/src/pause-review.ts`) refused it as a "statement of fact" because the label names the enrollment group ("currently enrolled", "degree").
Mom's Meals (runs <run id> and <run id>, "What is your highest level of education completed?") and Thrivent (run <run id>, "What is the highest level of education you have obtained?") were mapped and held by Track 141's option rule by design, since their lists offer "Some College" or "Some College, no degree", and their AI review was refused as a "mapped question".
Fix (Track 205): a current-student instruction to select the highest degree received (`highestEducationEnrolledInstruction`) is removed before the in-progress check and counts as the completed sense, so the Cooper Standard wording maps to highest_education_completed.
Decision rule: a list takes its one high-school diploma option only for a saved "High School Diploma" while the run's graduation date is ahead (Track 141).
Two or more high-school diploma options hold.
A list that also offers a partial-college option takes the high-school option only when the label carries the current-student instruction and the candidate saved Yes to full-time enrollment (`currentlyEnrolledSettles`, `packages/agent/src/saved-answers.ts`; the `currentlyEnrolled` resolution flag read by `factOptionDecision`).
Everything else holds by rule without echoing the level, and no degree that is not completed is ever inferred.
Regressions: `testing-harness/domain/highest-education-enrolled-track205.test.ts` (`pnpm test:domain`), `testing-harness/browser-worker/saved-fact-reuse-track141.test.ts` (`pnpm test:browser-worker:fast`), and `testing-harness/agent/saved-fact-reuse-track141.integration.test.ts` (`pnpm test:memory`).
Pending live verification: the manager's `pnpm questions:recheck --profile real` (dry run, then `--apply`) answers the Cooper Standard stop when the saved facts meet the rule, otherwise refreshes it as held by rule, and keeps Mom's Meals and Thrivent held by rule.

fixture: captured 2026-12-08 (the stored pause labels and options of runs <run id>, <run id>, <run id> and <run id>, read read-only; the tests name fictional companies)

## Refuted causes

- The span-answer guard refused the four questions. Evidence: none of the four stored pauses (<run id>, <run id>, <run id>, <run id>) has a span decision record, and their AI review notes name the saved-answer checks ("statement of fact", "mapped question"), not "span answering could not derive it".
- The option matcher could not read Cooper Standard's high-school option. Evidence: the stored pause of run <run id> has no suggested key, so the option rule never ran, and `HIGH_SCHOOL_OPTION` matches "High school graduate, diploma, or equivalent (GED)" while `HIGH_SCHOOL_PARTIAL` does not (the Track 205 domain test).
- Mom's Meals and Thrivent paused because the mapper missed them. Evidence: their stored pauses carry suggestedKey highest_education_completed with heldByRule, and their AI review refusal reads "(mapped question)".
- The statement-of-fact veto alone held Cooper Standard. Evidence: that veto runs only in the AI review after the mapper returned UNMAPPED (savedAnswerCheck, packages/agent/src/pause-review.ts); the planner had already held the question with no saved-fact link.
