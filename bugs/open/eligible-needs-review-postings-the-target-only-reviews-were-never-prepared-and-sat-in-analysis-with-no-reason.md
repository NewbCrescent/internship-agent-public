# Eligible needs-review postings the target only reviews were never prepared and sat in analysis with no reason

Found 2026-12-06 (Track 190), from the manager's read-only check of the real workspace for the candidate's goal "auto-submit. i want applicatioms to go out asap when they are ready and good".
On the real workspace (read-only, 2026-12-06), 1,158 jobs were ANALYZING with a NEEDS_REVIEW verdict, and 20 of them (created 2026-11-20 to 2026-12-04; for example SpaceX, xAI, Bedrock Robotics, Northrop Grumman, Skylarq, Intelura) had a current AI fit of 48–88, at or above the auto-submit bar of 40, a `reviewPursuit` that allowed them, no package, no browser run, and no timeline event.
Every watcher pass logged "prepared 0" and nothing about them.
Cause: the needs-review branch of `advancePipeline`'s prepare loop (packages/agent/src/pipeline-orchestrator.ts) prepared a posting only when the combined target and AI-fit decision was `apply`, and passed over every other outcome with a silent `continue`.
For all 20, `fitTargetDecision` at the bar said `apply`, but `postingTargetDecision` said `review`: 15 for the term ("the title names summer with another term or a co-op", "the description names both summer and another term") and 5 Dover postings for the location ("no country is stated").
A qualified posting with the same `review` decision is prepared, run, and held at the submit step for the candidate, so only these needs-review postings were left behind, with nothing saying why.
Fix (Track 190): a needs-review posting is prepared when `reviewPursuit` allows it, the target does not skip it (`apply` or `review`), and its current AI fit says `apply` at the auto-submit bar (`onFitLeaveReason`); the start step's needs-review gate (`readyStartGate`) asks only that the AI fit still says `apply`.
Auto-submit is unchanged: `submitAutomatically` still needs the combined decision `apply`, so a `review` posting is filled and held at the submit step with the target's reason, never sent automatically.
An eligible needs-review posting the pass leaves in analysis (a target skip, no current AI fit, an AI fit below the bar or not confident, the minimum fit) gets one "Not pursued on AI fit: <reason>" timeline note per reason change, and the pass log lists new notes.
Discovery skips and requirement-label holds keep their own records and get no note; the company cap and the graduation profile are still applied by the start step and the submit check, which log them.
Regressions: testing-harness/agent/needs-review-pursuit.integration.test.ts (`pnpm test:agent:pursuit`) and testing-harness/agent/pipeline-pass.integration.test.ts (`pnpm test:agent:pass`).

fixture: modelled (synthetic disposable workspaces; the real classification was read read-only from the real database on 2026-12-06)

Move to bugs/resolved/ once a real pass prepares these postings (for example SpaceX <run id>'s "Pursued on AI fit 70 despite unverified requirements: …") and notes the rest.

## Refuted causes

- The target passed and a later check in the loop stopped them. Evidence: `postingTargetDecision` returned "review" for all 20 and `fitTargetDecision(…, 40)` "apply" (read-only node:sqlite check of the real database with the pass's own functions, 2026-12-06); the combined decision was "review", which the needs-review branch dropped.
- `listJobSummaries` filtering (a posting without a current snapshot). Evidence: all 20 were returned by `listJobSummaries(database)` (same check).
- A discovery skip or a requirement-label hold. Evidence: `getDiscoverySkip` and `getRequirementLabelHold` were null for all 20 (same check).
- The minimum fit. Evidence: the watcher logs "min fit 0" (journalctl --user -u com.internship-agent.watch.real.service, 2026-12-06T17:34Z) and every displayed fit was 48–88.
- A missing or stale AI fit. Evidence: `getSemanticFit` was current (not stale) for all 20 (same check).
- A verdict or scoring mismatch between job_matches and `getMatchReport`. Evidence: `getMatchReport` returned NEEDS_REVIEW, eligible, for all 20, and `reviewPursuit` on it allowed all 20 (same check).
- An earlier package or browser run. Evidence: `getCurrentPackage` was null and `listBrowserRuns` empty for all 20 (same check).
- A per-pass limit. Evidence: the prepare loop (pipeline-orchestrator.ts lines 581–613 before Track 190) has no counter; only the fit step has FIT_ATTEMPTS_PER_PASS.
- The company cap or graduation-profile rule applied silently at preparation. Evidence: neither is read in the prepare loop (`companyStanding` is read only by the start step and `submitAutomatically`); Apex had 0 counted applications and its two postings were still not prepared.
- A preparation error. Evidence: the watcher journal for 2026-12-04 to 2026-12-06 has no "Preparation failed" line and every pass logged "prepared 0".
