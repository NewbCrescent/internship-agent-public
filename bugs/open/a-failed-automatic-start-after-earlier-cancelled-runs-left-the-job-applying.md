# A failed automatic start after earlier cancelled runs left the job applying

Found 2026-12-11 (Track 220 study, the real workspace read read-only).
Job <run id> (29 cancelled runs, 2026-11-30) and job <run id> (4 cancelled runs, 2026-11-28) are APPLYING with every run cancelled; the latest event of each is "Automatic browser run failed: database is locked", logged as a READY_FOR_REVIEW note while the job stayed APPLYING.
Job <run id> is APPLYING with no run at all; its latest event is its 2026-11-26 run start.
Cause (the first two): when an automatic start fails, `packages/agent/src/pipeline-orchestrator.ts` (about lines 814 and 837) moves the job from APPLYING back to READY_FOR_REVIEW only when `listBrowserRuns(...).length === 0`; with earlier cancelled runs it logs the note and leaves the job applying, so no later pass starts it again.
The check at about line 707 already treats a job whose every run is cancelled as having no live run.

Not fixed in Track 220: `pipeline-orchestrator.ts` belongs to the in-flight Track 217, so the code fix needs its own run with a regression that fails on the current code.
`pnpm jobs:status-audit --repair` (Track 220) restores <run id> and <run id> to READY_FOR_REVIEW with a logged event; it lists <run id> as stuck in APPLYING and leaves it for the manager.

fixture: modelled (the audit test's stranded job is modelled on <run id>'s rows read read-only on 2026-12-11)
