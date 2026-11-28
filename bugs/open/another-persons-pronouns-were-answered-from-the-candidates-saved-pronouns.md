# Another person's pronouns were answered from the candidate's saved pronouns

Found 2026-11-28 by Track 91's recheck (adversarial wordings): "What are your referrer's pronouns?" was answered from the candidate's own saved pronouns by the live planner and by the stop re-check, which would put a false statement on an application.
The candidate's answer to such a held question was also saved as the candidate's own pronouns: the pause answer's memory plan mapped the wrapped question ("How should "…" be answered?") to `pronouns`.
Strava's "What are your personal gender pronouns?" was held by the question mapper's protected-question rule because the label names gender, although the field is no longer a demographic one (Track 82).
No saved value is recorded here.

Cause:
1. The question mapper (`packages/agent/src/question-mapper.ts`) mapped every label naming pronouns to the candidate's `pronouns` fact, whoever the question was about; the planner (`planAutofill`, `packages/browser/src/autofill-planner.ts`, `matchPronounOption`) filled any `pronouns` resolution; Track 91's `sensitiveStopSettlement` (`packages/agent/src/pause-recheck.ts`) settled a stop from that same resolution; and `planPauseMemory` (`packages/agent/src/question-answers.ts`) saved any pronoun answer as the pronouns fact.
2. The mapper ran its protected-question rule on the raw label, so "gender pronouns" was refused as a gender question, while `classifyFieldRole` already read it as a pronoun question.

Fix (Track 92b): an anchored allow-list of the candidate's own pronoun questions (`isOwnPronounsQuestion`, `packages/browser/src/ats/field-roles.ts`), on the model of Track 82's identity shapes.
The question mapper checks a label naming pronouns before its protected-question rule: the candidate's own pronoun question maps to `pronouns` (so Strava's own "gender pronouns" wording maps), and any other is refused as protected.
The planner (`ownPronounsOnly`, `packages/browser/src/autofill-planner.ts`) drops a `pronouns` resolution on any label that is not the candidate's own pronoun question, so the field is held.
The stop re-check (`sensitiveStopSettlement`, `packages/agent/src/pause-recheck.ts`) settles a pronoun stop only on the candidate's own pronoun question.
`planPauseMemory` (`packages/agent/src/question-answers.ts`) judges a pronoun pause by its label: the candidate's own pronoun question saves the pronouns fact, and any other is used for that run only.
`answerRunPause` (`packages/agent/src/browser-orchestrator.ts`) saves an own pronoun answer by its label, not by the wrapped held question.
`classifyFieldRole` reads only the candidate's own "gender pronouns" label as a pronoun question; another person's "gender pronouns" label stays `eeo`.
A consequence: an optional "gender pronouns" question with no saved pronouns now waits for the pronouns answer like any "Pronouns" question, instead of being left empty; own wordings outside the allow-list (such as "Preferred name and pronouns") now pause.
Regressions: "the saved pronouns answer only the candidate's own pronoun question (Track 92b, fictional values)" in `testing-harness/browser-worker/self-identification.test.ts` (`pnpm test:browser-worker:fast`), "maps only the candidate's own pronoun question to the saved pronouns (Track 92b)" in `testing-harness/agent/question-mapper.test.ts` (`pnpm test:agent`), "fills the candidate's own pronoun questions from the saved pronouns and never another person's (Track 92b)" in `testing-harness/browser-worker/self-identification.integration.test.ts` (`pnpm test:browser-worker:local`), "never settles another person's pronoun stop from the saved pronouns (Track 92b)" and "saves an answer to the candidate's own pronoun question as the pronouns fact and another person's for this run only (Track 92b)" in `testing-harness/agent/question-aliases.integration.test.ts` (`pnpm test:agent:aliases:local`), and "saves an answer as the candidate's pronouns only from the candidate's own pronoun question (Track 92b)" in `testing-harness/agent/memory-service.integration.test.ts` (`pnpm test:memory`), all with fictional values; the wording lists live in `testing-harness/browser-worker/pronoun-wordings.ts`.

Read-only replay over the real held runs' pause labels (2026-11-28): "Pronouns" (16 pause records), "Preferred Pronoun" (10), "What are your personal gender pronouns?" (10), Strava's longer "We are dedicated to fostering … What are your personal gender pronouns?" (10), and "What pronouns do you use?" (3) are all the candidate's own pronoun question and map to `pronouns`; no held pause names another person's pronouns.

fixture: modelled (wordings written from the rechecks' adversarial cases and the held runs' recorded labels; fictional saved values)

Resolved once a live run fills Strava's pronoun question from the saved pronouns.

## Refuted causes
- A deny-list of third-party wordings closes the gap. Evidence: Track 92 small-lane rechecks rounds 1-3: each round found new third-party wordings still mapped to the saved pronouns (round 1: 15 of 40, such as "Next of kin pronouns" and "Your cousin's pronouns"; round 2: "Pronouns they use", "What pronouns does Alex use?", "Applicant 2 pronouns"; round 3: "Mentee's name and pronouns", "Pronouns (nominee)", "What pronouns should we use for Alex?", "Pronouns (them)" and 13 more).
- A fixed list of person nouns is enough to tell another person's pronoun question from the candidate's. Evidence: Track 92 round 1 recheck probe, 15 of 40 third-party wordings ("Next of kin pronouns", "Your cousin's pronouns", "Pronouns of the employee referring you") still mapped to the saved pronouns.
- Looking only at the words before "pronouns" is enough. Evidence: Track 92 round 2 recheck probes, "Pronouns they use", "Pronouns they go by", "What pronouns does Alex use?", and "Applicant 2 pronouns" still mapped to the saved pronouns.
