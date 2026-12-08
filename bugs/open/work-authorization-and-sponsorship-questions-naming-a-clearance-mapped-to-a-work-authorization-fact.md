# Work-authorization and sponsorship questions naming a clearance mapped to a work-authorization fact

Found 2026-12-07 (Track 200's rechecker; fixed by Track 201).
No saved value and no candidate detail is recorded here.

What happened:
Track 200's rechecker found that the authorized-to-work branch of `packages/agent/src/question-mapper.ts` is not guarded against a clearance.
Track 201 confirmed it: "Are you authorized to work in the U.S. and do you hold an active security clearance?" maps to `authorized_to_work`.
Answering a clearance requirement from work authorization alone could send a wrong statement of fact.

Cause:
1. `AUTHORIZED_TO_WORK` ("authorized to work", "work authorization") has no veto at all, so any text with it beside a clearance, a clearance level, or a polygraph mapped to `authorized_to_work`.
2. `NOT_WORK_AUTHORIZATION` vetoes `ELIGIBLE_TO_WORK`, `AUTHORIZATION_TO_WORK`, and `UNRESTRICTED_WORK` only for "clearance(s)" and "security", not for Secret, TS, SCI, public trust, or a polygraph.
3. `SPONSORSHIP` has no veto, so a sponsorship wording beside a clearance mapped to `requires_sponsorship`.
4. `ANY_EMPLOYER_QUESTION` in `packages/domain/src/fact-options.ts` accepts any short heading (`^[^:?]{1,60}:`), so the any-employer wording after a heading naming a clearance was still "exact" and mapped to `unrestricted_us_work_authorization`.
5. The export-control block maps through `mapStandardQuestion` and returns only a MAPPED result, so when that holds (citizenship beside a clearance) the mapper fell through to the authorization branch.
6. Track 200's guard (`CLEARANCE_WORDS` at the top of `citizenship()` in `packages/agent/src/standard-question-mapper.ts`) is reached only through `mapStandardQuestion`, after the authorization and sponsorship branches have returned.

Wording families that mapped to a single work-authorization fact before the fix (confirmed by the Track 201 regression run and a throwaway probe on the pre-fix code, posting country US):
1. Authorized to work or "work authorization" beside a clearance, a level, or a polygraph ("… and do you hold an active security clearance?", "… able to obtain a Secret clearance?", "U.S. work authorization and an active TS/SCI with polygraph", "(Public Trust required)") reached `authorized_to_work`.
2. Eligible to work or "current authorization to work" beside a level with no "clearance" or "security" word ("… an active TS/SCI?", "… an active Top Secret?") reached `authorized_to_work`.
3. Requirement sentences ("This position requires an active Secret clearance. Are you authorized to work in the United States?", "This position requires U.S. work authorization and an active clearance. Do you meet these requirements?", and "… Do you hold an active clearance?") reached `authorized_to_work`.
4. Sponsorship beside a clearance ("Will you require sponsorship now or in the future, and do you hold an active clearance?", "Will you require visa sponsorship? This position requires an active Secret clearance.", "Do you require sponsorship for a security clearance?", "Do you currently hold an active security clearance, or would you need sponsorship?") reached `requires_sponsorship`.
5. The unrestricted right to work beside a level or a polygraph ("… and an active TS/SCI with polygraph?") reached `unrestricted_us_work_authorization`.
6. The any-employer exact wording after a heading naming a clearance ("Security Clearance: Are you authorized to work in the United States for any employer?") reached `unrestricted_us_work_authorization`.
7. Export control, authorization, and a clearance ("Are you a U.S. person under ITAR, authorized to work in the United States, with an active clearance?") fell through to `authorized_to_work`.
8. The reverse case: "Are you legally eligible to work in the United States and eligible for a security clearance?" reached `security_clearance_eligible` alone, which does not settle the work-authorization half.
Not affected: any-employer near misses (already held), "Do you have current clearance to work in the United States?" (never work authorization), and "Will you require employer support to obtain a security clearance?" (not a sponsorship question; it stays `security_clearance_eligible`).

Real-DB search (2026-12-07, read-only, run ids, keys, field ids, and labels only, never a value):
- 3068 decisions in browser runs had a work-authorization basis key (`authorized_to_work` 1419, `requires_sponsorship` 1640, `unrestricted_us_work_authorization` 9); 115 had a recoverable label (a pause on the same job with the same field id, or a question alias recorded from the run); none names a clearance, Secret, TS, SCI, public trust, polygraph, or poly.
- 22 active fact aliases to those keys, 0 with a clearance wording; 0 pauses suggesting those keys with a clearance wording.
- 95 decisions in 51 submitted runs have no recoverable label; the current posting text of 2 of those runs names a clearance word ("U.S. clearance eligibility may be required depending on program"), so their fields were read from the public Greenhouse boards API on 2026-12-07:
  - Run 6e25a5da-3a14-4519-94f8-38dfa085f189 (Ironvale, "2027 Machine Learning Engineer Intern"), field `question_13226611007`, key `authorized_to_work`: "U.S. WORK AUTHORIZATION" / "Are you authorized to work in the United States?" (no clearance word).
  - Run 678ec2a5-c615-45a6-afe3-daf7cabb00a5 (Ironvale, "2027 Software Engineer Intern"), field `question_12114513007`, key `authorized_to_work`: "U.S. WORK AUTHORIZATION" / "Are you authorized to work in the United States?"; field `question_12114514007`, key `requires_sponsorship`: "Will you require sponsorship from Ironvale for employment now or in the future (e.g, H1B visa)?" (no clearance word).
- Track 199's GRVTY run fb097def-f1bd-47e0-b6ee-842d272e8517, field `question_8829576009`, key `unrestricted_us_work_authorization`: label "Employment Eligibility Information" (also the pause label on cancelled run <run id>), description "Are you authorized to work in the United States for any employer? *" (public Greenhouse boards API, job 4538647009, 2026-12-07); it names no clearance, so that answer stands.
- The current posting text may differ from what the form showed at submit time.

Fix (Track 201):
`clearanceInsteadOfWorkAuthorization` in `packages/agent/src/question-mapper.ts` handles any work-authorization, unrestricted or any-employer authorization, or sponsorship question (`namesWorkAuthorization`; a vetoed eligibility or authorization to work counts only when it names a place, `WORK_IN_PLACE`) that also names a clearance, a clearance level, or a polygraph (`namesClearanceWords`, Track 200's `CLEARANCE_WORDS`).
It runs at three points: inside the any-employer block, inside the unrestricted right-to-work block, and after the export-control block, before the authorization and sponsorship branches.
`anyEmployerAuthorizationQuestion` in `packages/domain/src/fact-options.ts` reads the exact wording as a near miss when it names a clearance, a level, or a polygraph (`CLEARANCE_NAMED`), so the browser planner pauses it too.
Kept on purpose: the question asked after a requirement sentence (Track 199's shape) goes to the one clearance fact it names alone ("This position requires U.S. work authorization and an active clearance. Do you hold an active clearance?" reads `holds_security_clearance`).
A work-authorization question asked after a clearance requirement holds, which is stricter than Track 200's citizenship boundary, because a question naming a clearance is never answered from a work-authorization fact.

Regressions: `testing-harness/agent/held-question-corpus-track200.test.ts` (Track 201 block, `pnpm test:agent`) and `testing-harness/domain/signed-statements-and-any-employer-track199.test.ts` (Track 201 block, `pnpm test:domain`).

Not fixed here (citizenship beside work authorization, with no clearance word; confirmed by a throwaway probe on 2026-12-07, unchanged by the fix):
- "Are you a U.S. citizen and authorized to work in the United States?" and "Are you authorized to work in the U.S. and a U.S. citizen?" map to `authorized_to_work`.
- "Are you a U.S. citizen or otherwise authorized to work in the United States?" maps to `authorized_to_work`, a reviewed expectation (`testing-harness/agent/question-mapper.test.ts`, a disjunction that work authorization settles).
- "Will you require sponsorship? This position requires U.S. citizenship." maps to `requires_sponsorship`.
- "U.S. Citizenship: Are you authorized to work in the United States for any employer?" maps to `unrestricted_us_work_authorization` (heading).
Changing the conjunction wordings is a separate plan-and-approve item.
(Track 202, 2026-12-07) These wordings are now handled in bugs/open/citizenship-beside-work-authorization-or-sponsorship-answered-from-a-single-fact.md.

fixture: modelled (synthetic wordings; no stored decision, alias, or pause carried one, so live confirmation is pending)

## Refuted causes
- A saved question alias routed a clearance wording to a work-authorization fact. Evidence: read-only query of candidate_question_aliases on 2026-12-07: 22 active fact aliases to work-authorization keys, 0 with a clearance wording.
- A submitted run answered a clearance question from a work-authorization fact. Evidence: the 2026-12-07 read-only search (115 labelled decisions, none naming a clearance; the two unlabelled Ironvale runs' fields read from the public Greenhouse boards API name none).
- GRVTY run <run id>'s "Employment Eligibility Information" named a clearance. Evidence: its description from the public Greenhouse boards API on 2026-12-07 is "Are you authorized to work in the United States for any employer? *".
- Track 200's citizenship guard also covered combined work-authorization wordings. Evidence: the guard sits in `citizenship()` of `standard-question-mapper.ts`, which the mapper reaches only after its authorization and sponsorship branches return; the Track 201 regression run on the pre-fix code failed with `authorized_to_work`, `requires_sponsorship`, and `unrestricted_us_work_authorization` (Track 201 implementer report).
