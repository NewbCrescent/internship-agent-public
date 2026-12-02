# Saved-fact blockers counted questions the rules leave to the candidate

The application scoreboard kept four "needs a fix" blockers after Tracks 83, 83b, 83d, 96 and 98 merged: b5700bfea08 "saved fact not used: willing_to_relocate" (8 applications: ID.me, Mom's Meals, Raft, Reliable Robotics, Shield AI), b0ef4b6d2aa "saved fact not used: graduation_date" (5: Hudson River Trading, Riot Games, Rocket Lab, Verkada), bb1e46ace6d "saved fact not used: available_start_date" (5: Cloudflare, Rocket Lab, Strava, Waymo) and b12ab004497 "saved fact not used: us_person_export_controls" (4: Toyota Research Institute, Trimble).
Cause: `pauseCause` (`packages/agent/src/pipeline-scoreboard.ts`) filed every open pause whose suggested key has a saved fact at its scope as "saved fact not used", so it could not tell a resolver hold, or a saved value that deliberately picks no offered option, from a real reuse gap.
Also, the stop re-check (`recheckRunPauses`) never rewrote the suggested key and scope of a pause it left open, so keys stored before Tracks 83, 95 and 96 stayed on the pause.

Per application (today's deterministic result on the stored wording):

- Reliable Robotics <run id> and <run id>: a 12-consecutive-week internship starting in a stated month range, and permanent relocation for a full-time role; resolver holds, candidate's questions.
- Raft <run id> and <run id>: relocation to listed places after the internship ends; resolver hold, candidate's question.
- Mom's Meals <run id> and <run id>: an open explanation of housing plans; resolver hold, candidate's question.
- ID.me <run id>: a commuting-distance list whose every Yes option states where the candidate lives now; the saved relocation answer deliberately picks none, candidate's question.
- Shield AI <run id>: a which-offices list; today unmapped (Track 95), a stale key.
- Hudson River Trading <run id> and <run id>: the earliest full-time start after graduation; today unmapped (Track 96), a stale key.
- Riot Games <run id> and Verkada <run id>: graduation years or month spans that all leave out the run's profile graduation date; candidate's question (graduation profile mismatch).
- Rocket Lab <run id>: a month/year bachelor's graduation list, a master's graduation list, and a dated session start list; see the companion bug file on those three.
- Strava <run id>: a preferred start date between two in-window dates; a preference, candidate's question.
- Cloudflare <run id> and <run id>: a full-time start after an offer; today unmapped (Track 83), a stale key.
- Waymo <run id>: a history row's "Start date" number box; a saved date is never typed into a number box, candidate's question.
- Toyota Research Institute <run id> and <run id>: a single-option acknowledgment under a deemed-export notice; the full wording is ambiguous today, a stale key (the stored label is clipped).
- Trimble <run id> and <run id>: a U.S.-person question that names dual citizenship; the saved status does not settle that part (the stored label is clipped).

Fixed in Track 124: pauses carry an optional `heldByRule` flag set by the planner (resolver holds with a key, the four `savedFactOptionHold` rules in `packages/domain/src/saved-fact-holds.ts`, the master's-degree graduation guard, and a saved date for a number box), and the board files a held pause with a saved fact as that question's "needs the candidate" blocker.
The stop re-check refreshes the suggested key, scope and flag of open stops it leaves open (unclipped labels; a clipped label only gains the flag when today's key and scope are the stored ones), and `pnpm questions:recheck` prints the count.
The Toyota Research Institute and Trimble stops keep their stored key until a new walk records their full wording.
Regressions: `testing-harness/domain/saved-fact-holds-track124.test.ts` (`pnpm test:domain`), `testing-harness/browser-worker/saved-fact-holds-track124.test.ts` (`pnpm test:browser-worker:fast`), `testing-harness/agent/saved-fact-holds-track124.integration.test.ts` (`pnpm --filter @internship-agent/agent test:memory`), and a case in `testing-harness/agent/pipeline-scoreboard.integration.test.ts` (`pnpm test:agent:scoreboard`).

fixture: captured 2026-12-02 (stored pause labels and options read read-only; the full TRI and Mom's Meals wordings from their public Lever forms, the full Trimble wording from run <run id>'s trace screenshot; the tests use fictional names and dates)

## Refuted causes

- The held wordings are reuse gaps the deterministic rules should answer. Evidence: read-only replay of today's resolveCandidateQuestion over the stored labels, 2026-12-02 (NEEDS_INPUT part holds for Reliable Robotics, Raft, Mom's Meals; UNMAPPED for HRT, Cloudflare, Shield AI; AMBIGUOUS for the captured full Trimble and TRI wordings).
- A plain recheck would clear them. Evidence: `pnpm questions:recheck --profile real` dry run 2026-12-02: 0 of 885 open pauses answerable, and the re-check never rewrote the saved-fact link of a pause it left open.
- The saved facts were missing or No. Evidence: read-only candidate_facts listing 2026-12-02 (all four keys current, user-sourced).
