# An earliest full-time start question mentioning the graduation date was read as the graduation date

Hudson River Trading's Greenhouse question "Based on your expected graduation date, when is the earliest you are eligible to begin full-time employment (not internship employment) at HRT?" (held runs <run id> and <run id>, single-month options "August 2026" to "August 2036") was held as "saved fact not used: graduation_date" (board blocker b0ef4b6d2aa).
Cause: the graduation-date mapping rule matched "expected graduation" in the question's preamble, so the pause named the saved graduation date although the question asks for a full-time start date, which is not the graduation date and is never inferred from it.
Fixed in Track 96: a question asking when the candidate may begin or start full-time employment, work, or a full-time role is not a graduation-date question (`FULL_TIME_START`, `packages/agent/src/question-mapper.ts`); it now waits as a plain candidate question.
Regression: the Track 96 case in `pnpm test:agent` (mapping), which fails on the old mapper.

The other two applications on the same blocker are not this defect.
Riot Games ("Please select the year you anticipate graduating from your academic program.", options "2027", "2028", "Already graduated", run <run id>) and Verkada ("When do you graduate?", options "Sept - Dec 2027" to "Sept - Dec 2028" and "Other", run <run id>) run on the transcript profile because their forms ask for a transcript, and that profile's saved graduation date falls in none of the offered options.
The matcher reads both option shapes (Track 89), so these pause correctly: choosing "Other", "Already graduated", or the default profile's date would state something the saved answer does not; they wait for the candidate's decision.
Regression: the Track 96 case in `pnpm test:domain` (term availability, Track 89 file) keeps a date no listed term holds unanswered.

## Refuted causes

- The Riot Games and Verkada option shapes (bare years, abbreviated month spans) are not read. Evidence: `factOption` picks "2028" and "May - Aug 2028"-style options for in-range fictional dates (probe 2026-11-28; Track 89 regression), and returns null only for a date outside every listed term.

Read-only replay (2026-11-28, `pnpm questions:recheck --profile real`, dry run): the summary line is the same before and after (saved_fact 0 both times); the full-time start question was never answerable by a saved fact and stays open for the candidate.
Runs already held keep their stored pause label until they are walked again.

fixture: captured 2026-11-28 (the stored pause labels and options of runs <run id>, <run id>, <run id>, and <run id>, read read-only; the test fixtures are fictional)
