# Held applications waited behind every other posting for a new AI fit after a profile change

Found 2026-12-05 on the real workspace. The board's biggest blocker
(b13d7fc6475) read "[needs the candidate] Fit: no current AI judgment — 8
applications, 5 held only by this" (Esri, GCM Grosvenor, Illumio, Pivotal
Software, Samsung Semiconductor, SkillSecure X). All 8 runs waited at the
submit step; GCM Grosvenor's run <run id> had every question answered and was
held only by this reason, so it could not auto-submit.

Each of the 8 had a version-2 AI fit at fit context 66, with its requirement
version and snapshot still current, no recorded failure, and no model call
since. A resume entry's role revision at 2026-12-05T10:36:07Z (Track 169,
`pnpm profile:entries`, the role changed from "Co-Founder" to "Founding
Software Engineer") raised the context version from 66 to 68: the revision's
insert trigger and the old revision's superseded-at update trigger (migration
0024) each bump it. That invalidation is legitimate, since the fit evidence
carries each approved entry's title, role, and bullets. It made 2,084
eligible postings stale at once.

The cause of the wait: `advancePipeline` walked `listJobSummaries` (newest
first) and attempted at most 25 fits per pass. The 8 held postings, created
2026-11-20 to 2026-11-27, sat at ranks 1,075 to 2,027 of that list. Since
10:36Z the passes re-assessed about 65 postings per hour, all newer ones, and
new discoveries kept entering ahead of the held postings. Applications already
at the submit step, where the AI fit alone decides the auto-submit, waited the
longest, and every later profile edit restarted the wait. The board meanwhile
filed the reason as the candidate's (`submitHoldCategory` returned
"needs-candidate" for any unrecognized submit-hold label), although nothing
was asked of the candidate.

Fix (Track 173): a pass now asks for AI fits nearest to an application first
(`fitAttemptOrder` in `packages/agent/src/fit-refresh.ts`: a run at the submit
step, another application in progress, a ready package, a qualified or
under-review posting, then the rest, newest first within each), with the same
rules (`fitAttemptCheck`, moved unchanged from the pass) and the same
25-per-pass limit. The board files "Fit: no current AI judgment" as its own
"waiting for the AI fit" category, since every pass re-assesses those fits.
`pnpm fit:refresh --profile real|demo [--held | --job <id> ...] [--limit N]`
lists the postings that need a current fit in that order (a read-only dry run
by default) and assesses them with `--apply` under the pipeline lock.
The keyword estimate still never stands in for the AI judgment, and
INSUFFICIENT_INFORMATION, LOW confidence, and degree gaps still go to review.

Regressions: `testing-harness/agent/fit-refresh.integration.test.ts` (`pnpm
test:agent:fit-refresh`; the first test fails on the newest-first walk) and the
Track 173 test in `testing-harness/agent/pipeline-scoreboard.integration.test.ts`
(`pnpm test:agent:scoreboard`).

fixture: modelled (a synthetic SQLite workspace modelled on the real counts; not resolved until a live pass or `pnpm fit:refresh --apply` on the real workspace confirms the held postings get a current AI fit)
live-confirmed: 2026-12-05 (`pnpm fit:refresh --profile real` after the merge)

Live confirmation (2026-12-05).
After the Track 173 merge, the manager ran `pnpm fit:refresh --profile real` live, and the held jobs got a current AI fit (semantic_fit_context version 68).

## Refuted causes

- Never assessed. Evidence: all 8 have a semantic_fit_cache row (real DB, read-only, 2026-12-05).
- A version-1 fit. Evidence: all 8 rows (and every row in the cache) have assessment version 2.
- A failed or skipped model call. Evidence: no semantic_fit_failures row for the 8 and no job.semantic_fit invocation for them since 10:36Z.
- The resume upload at 06:19Z (`pnpm profile:resume`) made the fits stale. Evidence: base_resumes has no fit trigger and context-66 fits were still written until 09:38:23Z.
- The facts saved today made the fits stale. Evidence: migration 0034 limits the candidate_facts triggers to graduation_date; the facts saved at 10:36:13Z left the version at 68.
- A requirement or snapshot change. Evidence: requirement_version and snapshot_id of all 8 match the current inputs.
