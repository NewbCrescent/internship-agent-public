# Held postings past the approval gate kept no stated country because nothing requeued them

Eight applications were held only by "Location: no country is stated, so it is not sent automatically" (board blocker bfbab2e02ef, 2026-11-28).
Each was APPLYING with one awaiting-approval automatic run (no open pause, no submit approval), every earlier run cancelled, and no `job_locations` row with a country:

- Zoox <run id> (run <run id>) and <run id> (run <run id>), Lever: `categories.location` "Foster City, CA", `country` "US".
  Each run has one answered pause ("When are you graduating? …") that the stop re-check answered from the saved graduation date, not the candidate.
- Esri <run id> (run <run id>), Greenhouse: location and office "Redlands, CA" (US).
- Esri <run id> (run <run id>), Greenhouse: location "Cardiff, Wales", office "Cardiff, UK" (GB), so the US-only rule rules it out once read.
- Garda Capital Partners <run id> (run <run id>) and <run id> (run <run id>), Greenhouse: location "Wayzata, Minnesota, United States" (US).
- Apex <run id> (run <run id>), Ashby: location "Los Angeles", address region "California", country "United States" (US).
- Threadline Studio <run id> (run <run id>), Lever: "Seoul", country "KR"; its snapshot already starts "Location: Seoul" but has no `job_locations` rows.

Cause: all but CLO were stored before Track 68, so their snapshots carry no `Location:` line.
A board check never revises a posting past the approval gate (`PROTECTED_POSTING_STATUSES`), and `pnpm backfill:board-locations` (Track 73) only listed them as kept, "requeue it before re-running this command".
Requeueing with `pnpm pipeline:retry` and then re-reading with a separate `backfill:board-locations --apply` released the pipeline lock in between, so the watcher's next pass started a fresh run first and the posting was APPLYING again before its board was read (the Esri, Garda and Apex jobs show 11 to 15 cancelled runs each).
`automaticRetryBlocker` also refused the Zoox runs ("you already answered one of its questions …") because a pause the stop re-check answered from saved answers counted like one the candidate answered.

Fixed in Track 98: `pnpm backfill:board-locations --profile real|demo --requeue-held [--apply]`.
Its dry run (read-only handle, no lock, no network) lists every kept posting as requeue or kept with the reason (`planHeldRequeues`, `packages/agent/src/board-location-backfill.ts`).
With `--apply` it cancels those runs and moves the postings back to ready for review (`requeueHeldPostings`, through `retryAutomaticRun`, which checks the blocker again), then re-reads their boards, all under one pipeline lock, so no pass starts a run before the stated location is read.
Only this command lets a question the stop re-check answered from saved answers (its own timeline line, `savedAnswerEventPrefixes` in `packages/agent/src/pause-recheck.ts`, on or after the run's start) not block the requeue; `pnpm pipeline:retry` is unchanged, and a pause the candidate answered still blocks both.
Regression: the Track 98 case in `pnpm test:jobs:local` (`testing-harness/jobs/discovery.integration.test.ts`).

Live steps for the manager (not done by the fix): run `pnpm backfill:board-locations --profile real --requeue-held` (dry run), then, after a database backup and when no pass holds the lock, the same with `--apply`.
Threadline Studio needs `pnpm backfill:extraction --profile real` (dry run, then `--apply` after a backup) and then `pnpm pipeline:retry --profile real --run <run id> --reason "Track 98: its stated Seoul location is read as South Korea"`, so the next pass rules it out.
Until a live pass runs, the auto-submit outcome of the requeued US postings is not verified.

## Refuted causes

- The extractor misses the board's stated place. Evidence: tsx probe 2026-11-28, `extractDeterministically(withLocation(...))` on each board's fields gives US for Zoox, Esri Redlands, Garda and Apex, GB for Esri Cardiff, and KR for CLO.
- The target's location rule is too strict. Evidence: `judgeLocation` passes a posting whose country is US (probe 2026-11-28).
- A JSON-LD `jobLocation` on the posting page is missed. Evidence: no posting source reads HTML; these postings come from the Lever, Greenhouse and Ashby JSON board APIs (docs/technical/06-job-posting-model/030).
- The board's item URL differs from the stored URL, so the re-read cannot match the posting. Evidence: Lever `hostedUrl`, Greenhouse `absolute_url` and Ashby `jobUrl` equal each job's stored `source_url` (2026-11-28).

fixture: captured 2026-11-28 (board API location field shapes of the Zoox, Esri, Garda Capital Partners, Apex and Threadline Studio postings, read-only; the tests use fictional names)
