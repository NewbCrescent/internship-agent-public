# Previous-employment questions saying directly employed or asking current employment were held

fixture: captured 2026-11-28 (stored labels of the held runs, replayed read-only; the tests use fictional names)

Found 2026-11-28 in the read-only survey of held questions (Track 88).
The saved previous-employment answers existed (a global answer and one company answer), yet 21 applications paused on previous-employment questions, 9 of them on nothing else.
`DeterministicQuestionMapper` (`packages/agent/src/question-mapper.ts`) left these wordings unmapped: "Have you previously been DIRECTLY employed with <company> …?" (no slot for "directly"), current-employment wordings about the posting's company ("Are you currently an active <co> employee?", "Are you currently an employee of this company?", "Are you currently employed by <co>?"), and returning wordings ("Are you a returning team member?").
The T-Mobile label then fell to the never-save contact rule, because "Mobile" in the company name read as a contact word.
Fix (Track 88): the mapper allows "directly", reads a returning wording that names no other organization as previous employment at the posting's company, and reads a current-employment question about this employer as narrower than the saved answer, so only a saved No answers it.
A question naming another organization (a parent group, an abbreviation, another company, "Are you currently a <university> employee?") stays unmapped and with the candidate, as Track 32 ruled and the manager confirmed on 2026-11-28: the saved answer was given for "have you worked here before".
`resolveCandidateQuestion` (`packages/agent/src/candidate-service.ts`) refuses the global No when the mapping fell back to the global scope while the posting's company has a saved Yes, and the existing `formerEmployerNamed` rule still refuses a No when the question names a company with a saved Yes.
An answer given to a current-employment question is used once (`answerCandidateQuestion`, `planPauseMemory`).
Questions about employment by the company's clients, partners, competitors, vendors, or suppliers, and "worked with <skill>", never map to previous employment.
Regressions: `pnpm test:agent` (`testing-harness/agent/question-mapper.test.ts`, the Track 88 previous-employment rows and the restored Track 32 rows), `pnpm test:memory` (`memory-service.integration.test.ts`, the Track 88 previous-employment test, including "Are you currently a UC employee?" and another company staying unmapped with a saved global No), and `pnpm test:agent:aliases:local` (`question-aliases.integration.test.ts`, the Track 88 stop re-check).
Read-only replay before the track (pre-track baseline): `open pauses: 485; would be answered by saved answers: 0 (saved_fact 0, … profile_field 0)`.
Read-only replay at round 2's start (round 1's code, which also answered other organizations from the global No): `open pauses: 563; would be answered by saved answers: 22 (saved_fact 9, … profile_field 13)`.
Read-only replay after round 2 (with the address and contact fixes of the same track): `open pauses: 570; would be answered by saved answers: 18 (saved_fact 4, … profile_field 14)`; the previous-employment matches left are this employer's (T-Mobile's "directly employed" question, Amplify's and Idaho National Laboratory's current-employment questions), and 3 held runs have every open stop answered (T-Mobile among them).

## Not fixed

- The parent-group, abbreviation, and another-company wordings (the National Interstate, Activision, Deeplocal, Signet, and FHLBank shapes) stay with the candidate by policy.

## Refuted causes

- The saved previous-employment answer was missing. Evidence: read-only fact listing 2026-11-28 (global and one company answer, user source).
- The resolver did not fall back from a company to the global answer. Evidence: candidate-service.ts company→global fallback and the existing memory-service test 'answers Yes for previous employment only at the saved company and No everywhere else'; the 9 labels returned UNMAPPED from the mapper itself (probe 2026-11-28).
- The global No settles questions about other organizations. Evidence: the manager's ruling 2026-11-28 (the saved answer was given for "have you worked here before"; the candidate's other internships are at employers not saved).
