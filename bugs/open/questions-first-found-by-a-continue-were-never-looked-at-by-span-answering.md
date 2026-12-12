# Questions first found by a continue were never looked at by span answering

Found 2026-12-11 (Track 219) on Blizzard's Workday application (run <run id>, job <run id>): the pause "Are you returning to school after this program?" (a list of "Select One", "Yes", "No") has no span record and no AI review note.
Two saved question-memory answers about returning to school after the internship were saved on 2026-12-05 before the run reached that question, and for a summer internship they entail the answer.
The question appeared when the run was continued on 2026-12-05 at about 06:39Z and reached "Application Questions 2 of 2"; job <run id>'s timeline has no "AI review looked at" line after that continue.
A continue started by `pnpm run:answer` (`packages/agent/src/run-answer.ts`) or by the pipeline for an answered run (`packages/agent/src/pipeline-orchestrator.ts`) runs with no pause reviewer, as 10-candidate-memory-policy 117 documents.
The pipeline pass's span re-check (`passSpanRecheck` → `staleSpanRuns`, `packages/agent/src/missing-basis.ts`) looked only at runs whose span records' basis version changed, so a question with no span record was never looked at.
A read-only count on 2026-12-11 found 34 of 291 held runs with such never-reviewed open questions (65 questions, before the eligibility filter).

Fix (Track 219, awaiting live confirmation).
`unreviewedSpanRuns` finds held runs with an eligible open question that has no span record and no AI review note, leaving out a run whose job timeline has an "AI review looked at" or "AI review could not run" line at or after the run's last update.
`passSpanRecheck` (`packages/agent/src/span-recheck.ts`) looks at those runs after the changed ones, within the same limit of 8 runs per pass; continues still run without the review.
Regression: `pnpm test:agent:track219:local` (`testing-harness/agent/held-questions-track219.integration.test.ts`), failing on the code before Track 219 (the pass returned null and no model was asked).
Not verified: whether the real model and verifier derive the returning-to-school answer; only a stand-in model is tested.

fixture: captured 2026-12-11 (labels, field kinds and option lists from the stored pauses and decisions of run <run id> and job <run id>'s timeline, read read-only; the tests use fictional values)

## Refuted causes
- The saved-answer matcher or scope missed the wording. Evidence: the pause of run <run id> has no span record and no AI review note, and job <run id>'s timeline has no "AI review looked at" line after the 2026-12-05 06:39Z continue; question memory is reused only on the same or a recorded wording by design.
- The saved answers were missing. Evidence: both saved answers were created 2026-12-05 at 01:04Z and 01:23Z, before the continue.
