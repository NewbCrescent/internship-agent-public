# Possible submissions of postings the target rules out stayed on the board as needing a fix

Fixed in Track 212 (merge <run id>), confirmed live 2026-12-11.

Found 2026-12-11 (Track 212): Holiday World's two Dover possible submissions, runs <run id> (job <run id>, "AI Engineer Internship (UNPAID)") and <run id> (job <run id>, "Software Engineer Internship (UNPAID)"), stayed in blocker bfce8f473a0 ("a submit may have gone through: check for a receipt before any retry", needs a fix) although `judgePay` rules both out (the candidate, 2026-11-24: "unpaid inter ships should be ruled out"), so they are never retried, and their attempts left the pass's 14-day receipt window on 2026-12-09.
Their notes are "Automatic submission failed: …", so `awaitsReceipt` is false and they were not the "waiting for a receipt" blocker either.

Cause: `buildScoreboard` and `observationCauses` (`packages/agent/src/pipeline-scoreboard.ts`) filed every such possible-submission hold as `UNCONFIRMED_LABEL` whatever the target said.

Fix (Track 212): `buildScoreboard` leaves out a possible-submission hold whose posting the target's text rules (`postingTargetDecision` under INTERNSHIP_AGENT_TARGET_TERM, never the AI fit) now skip: it is off the blocker board, out of the held count, and out of requeued or still running.
`buildScoreboard` takes an optional `target`; unset, it reads INTERNSHIP_AGENT_TARGET_TERM, and without a target term the board is unchanged.
The hold, run, and job are unchanged (the board writes no data), so nothing retries the run, it is never marked submitted without a receipt, and a trusted receipt still marks it submitted.
Details: `docs/technical/06-job-posting-model/415-application-scoreboard.md`.

Regression: the Track 212 case in `pnpm test:agent:scoreboard` (`testing-harness/agent/pipeline-scoreboard.integration.test.ts`) fails on the old code.
Harness impact: a new scenario in an existing suite; no new command, so `testing-harness/manifest.mjs` is unchanged.

fixture: modelled (synthetic workspace)

live-confirmed: 2026-12-11 (after merge <run id>)

Confirmed live 2026-12-11 (merge <run id>): the live scoreboard's possible-submission blocker bfce8f473a0 now lists only Digital Control and Pacific Defense; the two Holiday World UNPAID postings dropped off it.
Out of scope: the daily digest still reads such a job as an APPLYING job (`collectDigestSnapshot`).

## Refuted causes

- The postings were not ruled out by the target. Evidence: both titles contain "(UNPAID)", which `UNPAID_TITLE` (`packages/domain/src/application-target.ts`) reads as unpaid, so `judgePay` skips them (jobs <run id> and <run id>, real profile, read-only).
