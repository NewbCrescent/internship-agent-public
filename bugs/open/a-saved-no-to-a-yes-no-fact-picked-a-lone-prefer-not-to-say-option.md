# A saved No to a yes/no fact picked a lone prefer-not-to-say option

Found by Track 177's implementer on 2026-12-05 while reading `sentenceYesNoOption` (`packages/domain/src/fact-options.ts`); no live run has shown it yet.

fixture: modelled

For a saved No to `previously_worked_here` or `relatives_at_company`, when no option starts with "No", `sentenceYesNoOption` picked the one option containing a negation word (`NEGATION`: not, never, no).
"Prefer not to say", "I prefer not to answer" and "Choose not to disclose" contain "not", so on a list such as "Yes | Prefer not to say" the decline option was the only negated option and was chosen as the candidate's No.
A decline is not a No: the candidate's saved answer is No, and choosing a decline would state something the candidate did not say.
The same class of slip was open to any saved Yes/No through `booleanOption`, which takes the one option starting with the saved word, so "No answer" or "No, I prefer not to say" counted as a No.

Reproduction (old code): `savedYesNoOption("previously_worked_here", false, ["Yes", "Prefer not to say"])` returned "Prefer not to say", and `savedYesNoOption("relatives_at_company", false, ["Yes, I have relatives here", "I prefer not to answer"])` returned "I prefer not to answer".

Real data (read-only, 2026-12-05, `data/profiles/real/internship-agent.sqlite`): of 82 submitted or awaiting-approval runs (1,770 decisions), none has a fact-based decision whose value matches /prefer not|decline|not to (say|answer|disclose)/i.
The only decline-valued fact decisions in any run are voluntary self-identification answers (`eeo_*` keys) on paused or cancelled runs, which the self-identification rules govern.

Fix (2026-12-05): `isDeclineOption` (`packages/domain/src/decline-option.ts`) reads a decline option (prefer, choose, rather, or wish not to answer, say, disclose …; do not wish to answer; decline or decline to answer; no answer; no response; undisclosed), and `savedYesNoOption` and a boolean `standardAnswerOption` leave decline options out before any rule reads the list.
Round 2 (after merging Track 180): `sponsorshipDenialOption`, which `sponsorshipListOption` and the sponsorship fact-option path use, never counts a decline as the denial ("I do not wish to answer about visa sponsorship" matches its "do not … visa" wording); Track 180's `familyNoneOption` sees the decline-filtered list, and "None of the above applies to me" is not a decline.
A list whose only negated option is a decline now returns null, so the question pauses or another rule answers it; a real negated statement beside a decline ("I have not worked at <company>" beside "Prefer not to say") is still picked.
A refusal of something else ("No, I do not want to relocate", "No, I prefer not to relocate") is not read as a decline.
The race-only self-identification decline rule (`matchSelfIdentificationOption`, the candidate's rule of 2026-11-26) is in `packages/browser/src/ats/self-identification.ts` and is unchanged; its test in `testing-harness/browser-worker/self-identification.test.ts` still passes.

Regression: `testing-harness/domain/decline-option-not-a-saved-yes-no.test.ts` (`pnpm test:domain`); six of its cases fail on the old code.

Stays open until a live run confirms a list with a decline option pauses or picks the real No (modelled fixture).

## Refuted causes

- The browser planner, not the domain picker, chose the decline option. Evidence: a direct `savedYesNoOption` call on the old code returns the decline option (the regression's revert run, 2026-12-05).
- `booleanOption` picked "Prefer not to say". Evidence: it only takes options starting with "yes" or "no"; on "Yes | Prefer not to say" the pick came from the negated-statement filter in `sentenceYesNoOption` (the regression's revert run, 2026-12-05).
- Submitted or awaiting-approval runs already sent a decline as a saved No. Evidence: read-only check of the real database on 2026-12-05 found 0 such decisions in 82 runs.
