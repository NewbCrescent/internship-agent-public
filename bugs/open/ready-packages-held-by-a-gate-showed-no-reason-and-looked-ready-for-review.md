# Ready packages held by a gate showed no reason and looked ready for review

Found 2026-11-30 (Track 112), from the candidate's question why applications in the review queue said "ready for review" instead of being submitted automatically.
On the real workspace (read-only, about 20:00Z), 28 READY_FOR_REVIEW jobs had no browser run and a newest event "Verified package ready for candidate review.".
Every one was held by an existing gate, and none was eligible but starved:
15 by an iCIMS host hold (all 12 Lutron postings on studentopportunities-lutron.icims.com, held "captcha" at 2026-11-30T19:27:41Z after the drain pass's one Lutron start met iCIMS's CAPTCHA on the account step; Capital Blue Cross and Kimley-Horn "captcha"; Lifeway "consent-unknown");
9 by the company cap (Strava 3, Tinder 2, Bandwidth 3, TRI 1);
3 by the AI fit skip line (Illumio 30, Raytheon 25, Cadence 28, below 40);
1 by a Workday sign-in wait (NVIDIA nvidia.wd5).
The watcher's journal showed only counts ("iCIMS: 24 → 37 applications wait on 14–15 sites", "Workday: 8 applications wait for sign-in on 6 sites"), never which job waited or why.

Cause: the start step of `advancePipeline` (packages/agent/src/pipeline-orchestrator.ts) passed over ready packages for several reasons (an iCIMS or Workday host wait, a needs-review posting whose decision was no longer apply, requirement labels from rules, no application link, a held requirement label, an unverified package) without recording the reason on the job.
It logged the target skip ("Not pursued for your target: …") and the company cap ("Company cap: …") only once ever per job, so after a re-preparation the newest event said "Verified package ready for candidate review." and the dashboard showed the job as ready for review with nothing explaining why it never started.
The scoreboard counted such re-prepared capped or skipped jobs as ready for the same reason.

Fix (Track 112): `readyStartGate` decides what the start step does with each ready package, in the start loop's existing order, and the loop and the new read-only `pnpm pipeline:ready` share it.
A package the start step passes over gets one timeline note per reason change ("Not started automatically: <reason>"), and the target skip and company cap events are logged again, with the same wording, when the package was prepared again since; which packages start is unchanged.
The pass log lists each new note ("not started <company — title>: <reason>"), new prepared packages read "Verified package ready to apply.", and the dashboard's Review Queue was removed (prepared packages read "ready to apply" under Applications).
Regressions: the Track 112 cases in testing-harness/agent/needs-review-pursuit.integration.test.ts (`pnpm test:agent:pursuit`) and the pass-log case in testing-harness/agent/pipeline-pass.integration.test.ts (`pnpm test:agent:pass`).

fixture: modelled (synthetic disposable workspaces; the real classification was read read-only from the real database and the iCIMS accounts file's hold kinds on 2026-11-30)

Move to bugs/resolved/ once a real pass logs the notes (for example Lutron's "Not started automatically: iCIMS studentopportunities-lutron.icims.com: …").

## Refuted causes

- A per-pass run cap. Evidence: the start loop (pipeline-orchestrator.ts, before Track 112 lines 431–530) has no counter and visits every READY_FOR_REVIEW job, highest current AI fit first; the watch unit (`systemctl --user cat com.internship-agent.watch.real.service`) sets no TimeoutStartSec or RuntimeMaxSec.
- The start loop takes only postings prepared in the same pass. Evidence: it iterates `listJobSummaries(database)` filtered to READY_FOR_REVIEW, not `report.prepared`.
- A missing or stale AI fit on drained postings. Evidence: all 28 jobs have a current (not stale) version-2 semantic_fit_cache row (real database, read-only, 2026-11-30).
- Needs-review "pursued on fit" packages excluded from automatic starts. Evidence: the start loop skips a NEEDS_REVIEW package only when the combined target and fit decision is not "apply"; all 12 Lutron decisions were "apply", and they were held by the iCIMS host's CAPTCHA hold.
- A status the selector skips. Evidence: all 28 were READY_FOR_REVIEW with a verified, unblocked current package and only MODEL requirement labels.
