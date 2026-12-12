# A closed Workable posting's job board was read as a form and its location filter held as a saved answer not used

Found 2026-12-12 (Track 230): the scoreboard listed blocker b998c1c1117, `saved answer not used: "location"`, as a code fault.
The job is Digital Control <run id> ("Software Engineering Intern", `apply.workable.com/digital-control/j/AB9A181560/apply/`).
Its run <run id> was created and paused at 2026-12-11T11:53:39Z, right after the candidate-verdict reopen of run <run id>.
The run's five stored decisions are not an application form: `ia-control-1` "search jobs…" (text, skipped), `workplace-types-filter_input` "workplace type" (select, its placeholder kept), `locations-filter_input` "location" (select, paused), `departments-filter_input` "unlabeled input control 4" (text, skipped), and `worktypes-filter_input` "work type" (select, its placeholder kept).
No name, email, or resume field was read.
The location filter's options were other jobs' office places, and its pause asked which option to choose for the saved location answer.
The AI review's verdict on that pause was needs_candidate, with no suggested answer.
Workable's public job endpoint for digital-control/AB9A181560 answered 404 "Not Found" on 2026-12-12.
Run <run id> had read the real Workable form at the same address on 2026-11-28 (its submit evidence shows the contact and resume fields).

Cause: the posting closed, and Workable drew the account's job board at its address.
`startBrowserRun` read the board's search box and filter lists as the form.
`hasApplicationFields` was false and no closed-posting words matched, but the automatic no-form stop fires only when no field has a known kind, and the filter lists do.
So the run was planned, and the location filter became a question that the scoreboard filed as an unused saved answer, because the candidate has a saved "location" answer.
This is the shape Track 181 fixed for Rippling (`ripplingClosedPostingNotice`), on Workable.

Fix (Track 230): `workableJobBoardShown` in `packages/browser/src/site-navigation.ts` reads a page on apply.workable.com with one of the board's `*-filter_input` lists and no application field as Workable's job board.
`findWorkableJobListing` in the new `packages/agent/src/workable-job-listing.ts` asks Workable's public job endpoint about the posting's job, sending only the account slug and the shortcode, and reports it gone only on a 404.
`startBrowserRun` in `packages/agent/src/browser-orchestrator.ts` never plans the board: an automatic run whose lookup answers 404 is a `PostingClosed`, and any other answer, a failed or turned-off lookup, or a candidate-started run (which never asks) stops with "No application form was reached at <page>: Workable showed a job board …".
Reuse of the saved location answer was not correct here: the field is a job-board filter, not an application question, and a candidate's own location never answers a list of office choices.

Regressions: `pnpm exec vitest run testing-harness/browser-worker/workable-closed-board-track230.integration.test.ts`, also run by `pnpm verify:feature -- browser` in the `browser-run-lifecycle` suite; its `startBrowserRun` and pipeline cases fail on the old code.

fixture: modelled (control ids and labels from run <run id>'s stored decisions, 2026-12-11; the run trace was pruned and no DOM was captured; the 404 read 2026-12-12)

Live confirmation pending: the manager's retry of run <run id> should end the job as "Posting closed"; this bug stays in `bugs/open/` until then.
This fix does not touch submission state.

Live-confirmed 2026-12-12: Digital Control run <run id>'s retry ended "Posting closed" at 14:04:47Z (Workable's "This job is no longer available" notice); no job-board field was planned.

## Refuted causes

- The saved "Location" answer failed a scope or option match on an application question. Evidence: run <run id>'s decisions are Workable's job-board controls (`ia-control-1` "search jobs…", `workplace-types-filter_input`, `locations-filter_input`, `departments-filter_input`, `worktypes-filter_input`); no name, email, or resume field was read, so there was no application question to answer.
- A guardrail or the AI review withheld a reusable saved answer. Evidence: the pause's suggestedKey is null and its options are other jobs' office places; the AI review's needs_candidate verdict was correct for a filter, and no reuse is correct for a board filter.
- The posting is open and its form sits behind an Apply entry. Evidence: Workable's public job endpoint for digital-control/AB9A181560 answered 404 on 2026-12-12, while run <run id> read the real form at the same address on 2026-11-28.
- The scoreboard misfiled a correct candidate question. Evidence: its rule (a current question-memory answer for "location") fired correctly on its inputs; the run should never have been planned.
