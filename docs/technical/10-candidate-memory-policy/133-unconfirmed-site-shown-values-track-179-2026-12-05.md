**Unconfirmed shown values are asked, not kept (Track 179, 2026-12-05).**
The manager decided on 2026-12-05, under the candidate's full-authority grant, that a run never stays silently stuck on a value the site shows that none of the candidate's saved answers confirms.
When a saved answer of the candidate's matches the shown value, the agent keeps it as confirmed; otherwise it asks the question like any other, and the candidate's answer confirms or replaces the shown value.
The agent still never submits an unconfirmed shown value automatically, so this does not widen the auto-submit policy.
`keepShown` (packages/browser `src/autofill-planner.ts`) still keeps a shown value with `SITE_VALUE_KEPT_REASON` when nothing saved applies to the field (no resolution, a plain unavailable one, or "How did you hear about us?" answered by its own rule).
On a recognized question that nothing saved settles, a shown value is kept with `SITE_VALUE_CONFIRMED_REASON` and the saved value's basis when the profile country matches a phone-country picker or a saved question answer is exactly the shown value (`matchOfferedOption`).
Otherwise the planner pauses with the standard question `How should "<label>" be answered?`, the field's offered options, and the decision reason `UNCONFIRMED_SITE_VALUE_PAUSE_REASON` (`unconfirmedShownPause`); neither the reason nor the question echoes the shown value or a saved answer.
A resolved or needs-input saved fact keeps its key and scope on that pause, held by rule.
Since Track 179 the planner no longer writes `UNCONFIRMED_SITE_VALUE_REASON`, and a confirmed keep does not hold an automatic submission (`autoSubmitBlockers`, packages/domain `src/submission-mode.ts`).
A pronoun question whose label is not on Track 92b's own-pronouns allow-list (`isOwnPronounsQuestion`) and that already shows a value is asked the same way.
Its answer is used for that run only (`planPauseMemory` files it as `blocked_protected`), never saved as the candidate's pronouns.
If such a label turns out to be the candidate's own question, adding it to the allow-list lets the saved pronouns answer it.
`autoSubmitBlockers` still holds a run that keeps a shown value with `UNCONFIRMED_SITE_VALUE_REASON` or the legacy reason (`isUnconfirmedSiteValueReason`, blocker text `UNCONFIRMED_SITE_VALUE_BLOCKER`).
Such a run has no question on the answers page, so `pnpm questions:recheck` lists each held run (paused or awaiting approval) that keeps one, and `--apply` retries each once (`retryUnconfirmedShownRuns`, retry reason `UNCONFIRMED_SHOWN_RETRY_REASON`, packages/agent `src/automatic-retry.ts`) so the next fill asks the question.
A run `automaticRetryBlocker` refuses (one the candidate started, one with an answer of the candidate's, one with another open run) and a job already retried for this reason are left as they are.
The scoreboard files the remaining hold as needs-fix with its remedy (`UNCONFIRMED_SHOWN_VALUE_LABEL`, packages/agent `src/pipeline-scoreboard.ts`), not as the candidate's.
On 2026-12-05 the only held run with such a keep was Littelfuse's Workday run on job <run id> (`bugs/open/a-shown-value-no-saved-answer-confirmed-held-a-run-with-no-question-to-answer.md`).
`pnpm test:browser-worker:fast` covers the planner rule, Littelfuse's shape for every unlisted and third-party pronoun wording, and both confirmed keeps (self-identification.test.ts, recognition-planner.test.ts).
`pnpm test:domain` covers the blockers and `isUnconfirmedSiteValueReason` (submission-mode.test.ts).
`pnpm test:agent:retry` covers `retryUnconfirmedShownRuns` and the `questions:recheck` lines (automatic-retry.integration.test.ts).
`pnpm test:agent:scoreboard` covers the needs-fix filing (pipeline-scoreboard.integration.test.ts).
`pnpm test:browser-worker:local` covers a run that pauses on such a pronoun question and continues with the candidate's answer, leaving the saved pronouns unchanged (self-identification.integration.test.ts).
The real Littelfuse questionnaire sits behind a Workday sign-in, so only a live retry confirms it.
