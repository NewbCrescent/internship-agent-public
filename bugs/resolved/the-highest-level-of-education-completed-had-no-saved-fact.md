# The highest level of education completed had no saved fact

Idaho National Laboratory (runs <run id> and <run id>) asked "What is your highest level of education completed?" with "No formal education completed | High School Diploma / GED | Technical Certificate and/or Associate's Degree | Bachelor's Degree | Master's Degree | Doctoral Degree".
Amplify (runs <run id> and <run id>) asked "Please share your highest level of education completed" with "High school or equivalency diploma | Technical certificate | Associate degree | Bachelor degree | Masters degree | Doctorate".
Mom's Meals (runs <run id> and <run id>) asked the INL wording with "Select... | Some High School | High School Diploma/GED | Some College | Associate Degree | Bachelor Degree | Post Graduate Degree".
The mapper returned UNMAPPED and the fact catalog had no key for it, so every run waited for the candidate although the candidate's own saved answer to an earlier wording states the highest level completed.

Fix (Track 141): a new catalog fact `highest_education_completed` (`packages/domain/src/candidate-facts.ts`, levels High School Diploma, Associate's Degree, Bachelor's Degree, Master's Degree, Doctorate), saved only by promoting the candidate's own saved answer (`pnpm profile:answers --promote <id> --key highest_education_completed`) and never inferred.
The mapper maps highest-education wordings that ask for a level completed or received (`isHighestEducationCompletedQuestion`), never one pursued or expected.
A list takes its one high-school diploma option only for a saved "High School Diploma", only while the run's graduation date is ahead, and never on a list that also offers a partial-college option such as "Some College" (`highestEducationOption` in `packages/domain/src/fact-options.ts`); otherwise the planner holds it by rule without echoing the level.
Mom's Meals stays with the candidate by design: "Some College" may also fit a current university student.
Regressions: `testing-harness/domain/saved-fact-reuse-track141.test.ts`, `testing-harness/browser-worker/saved-fact-reuse-track141.test.ts`, `testing-harness/agent/saved-fact-reuse-track141.integration.test.ts`.

Pending live verification: the manager's promotion of saved answer <run id> to `highest_education_completed` and a stop re-check (`pnpm questions:recheck`) must answer the INL and Amplify stops and hold the Mom's Meals one by rule.

fixture: captured 2026-12-03 (stored labels and options)

Resolved (2026-12-08, Track 206): the stop re-check of 2026-12-03 18:07Z answered INL runs <run id> and <run id> and Amplify run <run id> from the saved highest_education_completed fact ("found in your saved answers (the question mapper's key)"), and Mom's Meals runs <run id> and <run id> still hold it by rule.

## Refuted causes

- The candidate's saved Granite answer should already answer it. Evidence: question memory is reused only for the same normalized wording, and Granite's wording names Leidos and differs.
