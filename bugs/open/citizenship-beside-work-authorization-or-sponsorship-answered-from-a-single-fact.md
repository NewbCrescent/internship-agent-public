# Citizenship beside work authorization or sponsorship answered from a single fact

Found 2026-12-07 (Track 201's probe; fixed by Track 202).
No saved value and no candidate detail is recorded here.

What happened:
Track 201 confirmed that "Are you a U.S. citizen and authorized to work in the United States?" maps to `authorized_to_work`, that citizenship beside sponsorship maps to `requires_sponsorship`, and that "U.S. Citizenship: Are you authorized to work in the United States for any employer?" maps to `unrestricted_us_work_authorization`.
Answering a two-part statement of fact from one fact could send a wrong answer.

Cause:
1. `AUTHORIZED_TO_WORK` ("authorized to work", "work authorization") has no citizenship veto, so a Yes/No question naming citizenship or permanent residence and authorization reached `authorized_to_work`.
2. `SPONSORSHIP` has no veto, so citizenship beside sponsorship reached `requires_sponsorship`, whichever way the sponsorship was phrased.
3. `ELIGIBLE_TO_WORK` and `AUTHORIZATION_TO_WORK` are vetoed by a citizenship word (`NOT_WORK_AUTHORIZATION`), so "Are you a U.S. citizen and eligible to work?", "Are you a U.S. citizen with authorization to work in the United States?", and "Citizenship: Are you legally eligible to work in the United States?" fell through to `mapStandardQuestion`, whose `citizenship()` read `us_citizen`.
4. The export-control block sent "Are you a U.S. person under ITAR and authorized to work in the United States?" and "Are you a U.S. person or otherwise authorized to work in the United States?" to `mapStandardQuestion`, whose `citizenship()` read `us_person`.
5. A requirement sentence or heading naming work authorization reached `authorized_to_work` before any reading of the question asked ("This position requires U.S. work authorization. Are you a U.S. citizen?", "This position requires U.S. citizenship and work authorization. Do you meet these requirements?").
6. Track 200's and Track 201's guards fire only on clearance words (`CLEARANCE_WORDS`).

Wording families and their pre-fix keys (the implementer's pre-fix run of the Track 202 block and a throwaway probe on the pre-fix code, posting country US, fieldKind select):
1. Citizenship or permanent residence and "authorized to work" ("Are you a U.S. citizen and authorized to work in the United States?", "Are you authorized to work in the U.S. and a U.S. citizen?", "Are you a U.S. citizen or permanent resident and authorized to work in the United States?", "Are you a lawful permanent resident and authorized to work in the U.S.?", "Are you a U.S. citizen and authorized to work in the U.S.: Yes/No") reached `authorized_to_work`.
2. Citizenship and eligibility or authorization to work ("Are you a U.S. citizen and legally eligible to work in the United States?", "Are you a U.S. citizen and eligible to work?", "Are you a U.S. citizen with authorization to work in the United States?") reached `us_citizen`.
3. A U.S. person and authorization ("Are you a U.S. person under ITAR and authorized to work in the United States?", "Are you a U.S. person or otherwise authorized to work in the United States?") reached `us_person`.
4. Citizenship beside sponsorship ("Are you a U.S. citizen, or will you require sponsorship?", "Are you a U.S. citizen and will you not require sponsorship now or in the future?", "Will you require sponsorship? This position requires U.S. citizenship.", "Do you require visa sponsorship, or are you a U.S. citizen or permanent resident?") reached `requires_sponsorship`.
5. A question referring back to a requirement or heading naming both ("This position requires U.S. citizenship and work authorization. Do you meet these requirements?", "U.S. Citizenship and Work Authorization: Do you meet these requirements?") reached `authorized_to_work`.
6. The question asked after a heading or requirement sentence was misread: "Citizenship: Are you legally eligible to work in the United States?", "U.S. Citizenship: Are you eligible to work?", and "This position requires U.S. citizenship. Are you legally eligible to work in the United States?" reached `us_citizen`, and "This position requires U.S. work authorization. Are you a U.S. citizen?" reached `authorized_to_work`.
Already read as asked before the fix, and kept: "U.S. Citizenship: Are you authorized to work in the United States for any employer?" (`unrestricted_us_work_authorization`), "U.S. Citizenship: Are you legally authorized to work in the United States?" (`authorized_to_work`), "This position requires U.S. citizenship. Will you now or in the future require sponsorship?" (`requires_sponsorship`), and the reviewed disjunction "Are you a U.S. citizen or otherwise authorized to work in the United States?" (`authorized_to_work`).

Real-DB search (2026-12-07, read-only; run ids, keys, field ids, and labels only, never a value):
- 3071 decisions in browser runs had a work-authorization basis key (`authorized_to_work` 1420, `requires_sponsorship` 1642, `unrestricted_us_work_authorization` 9); 115 had a recoverable label (a pause on the same job with the same field id); none names citizen, citizenship, U.S. person, permanent resident, green card, or national.
- 1 active fact alias to those keys names citizenship: `unrestricted_us_work_authorization` ← "Are you legally authorized to work in the United States without restrictions for any employer (such as U.S. citizen, lawful permanent resident, asylee, or refugee?)?" (source saved_answer_match, run 3f8e27d8-3591-4efd-ae2f-798034ef4d59, paused); it is an example list, not a conjunction, and the mapper's any-employer block already maps it (Track 125), before the Track 202 rule.
- No answered candidate question (candidate_question_answers) names citizenship beside work authorization or sponsorship.
- Submitted runs: 107 such decisions in 55 runs, 11 with a recoverable label (none naming citizenship), 96 without.
- 13 of those submitted runs have current posting text naming citizenship words; their forms were read from the public Greenhouse boards API on 2026-12-07 where reachable, and no work-authorization or sponsorship field names citizenship:
  - Run 8049a220-90bc-4925-9072-6fe004b429ff (Mach Industries), field `question_7715257009`, key `authorized_to_work`: "Are you legally authorized to work in the United States?" (citizenship is a separate "Citizenship Status" question, `question_7715258009`).
  - Run 95c4b208-9489-4251-895a-fd9c4a7390c6 (Trace3), field `question_71478196`, key `requires_sponsorship`: "Will you now or in the future require sponsorship for employment visa status?".
  - Run 9a0983b2-240d-4adc-bb70-95741986a37c (Figma), field `question_19835369004`, key `authorized_to_work`: "Are you authorized to work in the country for which you applied?".
  - Runs bc2c7cd8-2dd2-4b65-b90d-409428053ca2 and da3ced00-bcda-4b9b-ae3a-84b2ad9b6e1e (Voyager Technologies), fields `question_7741299009` / `question_7741268009`, key `authorized_to_work`: "Are you legally authorized to work in the United States for any employer?" (description "Work Authorization"); fields `question_7741300009` / `question_7741269009`, key `requires_sponsorship`: "Will you now or in the future require employment visa sponsorship?" (description "Sponsorship").
  - Ironvale runs <run id>… and <run id>… and GRVTY run <run id>… were read by Track 201 (no citizenship word in those fields).
  - Not recoverable: Orbitline run 59b66ea7-1b15-4f97-81f8-0bd317fa8a4a (board returns 404), Veeam Software run be78c4ec-8c16-4984-aebd-d60f84c97110 (EU board API host not reachable), and the Ashby runs 577404a0-bfac-4859-b9c6-a5aa342f28c1 (Mercor), 83206004-2cf6-4b55-a576-c03562b13b7e and b140301c-680a-433b-acd7-955071a48b38 (First Resonance), whose forms have no public questions API.
- The current posting text may differ from what the form showed at submit time.

Fix (Track 202):
`citizenshipBesideWorkAuthorization` in `packages/agent/src/question-mapper.ts` reads any Yes/No question that names U.S. citizenship or residence status (`CITIZENSHIP_STATUS`: citizen or citizenship, permanent resident or residence, green card, U.S. national, U.S. person) beside work authorization or sponsorship.
It runs after the any-employer and unrestricted right-to-work blocks and before the export-control block, so the export-control block no longer reads a U.S. person beside authorization as `us_person`.
A short heading (`^[^:?]{1,60}:`, as `anyEmployerAuthorizationQuestion` reads it) or a requirement sentence (Track 199's `questionAfterRequirement`) is a title, not a condition: the Yes/No question after it is mapped on its own when it names only one of the two.
A question after it that names neither refers back to it ("… Do you meet these requirements?") and holds.
Citizenship beside sponsorship always holds, because sponsorship is phrased the other way and a combined Yes/No has no single polarity.
The reviewed disjunction "Are you a U.S. citizen or otherwise authorized to work in the United States?" keeps `authorized_to_work`; any other combination holds.
Text that is not a Yes/No question, or that names a clearance word (Tracks 200 and 201), is left to the existing rules.
A held question is a candidate question (AMBIGUOUS): it is answered once and never stored, and the AI pause review refuses a mapped question, so the hold cannot be bypassed.

Decision (hold instead of compose):
The mapping contract carries one key per question (`questionMappingSchema` MAPPED has a single `key`), and `resolveCandidateQuestion` resolves that one key.
The only existing way to compose two facts is a derived key built at resolve time (for example `government_or_military_service_ever` in `packages/agent/src/standard-answers.ts`), which needs a new fact key, domain definitions, and a resolver branch for each pair and polarity; that is not clean for an open family of conjunctions.
The standard mapper already holds a question that combines several groups, and Tracks 200 and 201 held the same class of combined statement-of-fact questions.
Sponsorship's negative polarity makes a mixed Yes/No meaning unclear.
The read-only search found no such wording in the candidate's data, so a new contract would serve no observed question.
Decision (heading): the question actually asked decides, as Track 199 reads requirement preambles and as the Greenhouse collector puts a field label in front of the question; so "U.S. Citizenship: Are you authorized to work in the United States for any employer?" keeps `unrestricted_us_work_authorization`, which the strict resolver builds only from a saved citizenship or permanent-residence basis or a saved No to authorization, and the heading counts as part of what is asked only when the question after it names neither family.

Regressions: `testing-harness/agent/held-question-corpus-track200.test.ts` (Track 202 block, `pnpm test:agent`).

Not changed here:
- A select or text label that is not a Yes/No question and names citizenship and work authorization (a status list such as "Citizenship and work authorization status") keeps today's handling.
- The unrestricted right-to-work block keeps holding any citizenship wording.
- "Are you a U.S. citizen, permanent resident, or otherwise eligible to work in the United States without sponsorship?" now holds (only the "authorized to work" disjunction is reviewed); before the fix it read `us_citizen_or_permanent_resident`.

fixture: modelled (synthetic wordings; no stored decision, alias, or pause carried one, so live confirmation is pending)

## Refuted causes
- A saved question alias routed a citizenship-and-work-authorization wording to a work-authorization fact. Evidence: read-only query of candidate_question_aliases on 2026-12-07: the one alias to a work-authorization key naming citizenship is the any-employer example list, which the any-employer block maps before the Track 202 rule.
- A submitted run answered a citizenship-and-work-authorization question from one fact. Evidence: the 2026-12-07 read-only search (115 labelled decisions, none naming citizenship; the public Greenhouse forms of the Mach Industries, Trace3, Figma, and both Voyager runs name no citizenship in their work-authorization or sponsorship fields).
- Track 200's citizenship guard or Track 201's clearance guard already covered these wordings. Evidence: both fire only on `CLEARANCE_WORDS`; the Track 202 regression run on the pre-fix code failed with `authorized_to_work`, `us_citizen`, `us_person`, and `requires_sponsorship` (Track 202 implementer report).
