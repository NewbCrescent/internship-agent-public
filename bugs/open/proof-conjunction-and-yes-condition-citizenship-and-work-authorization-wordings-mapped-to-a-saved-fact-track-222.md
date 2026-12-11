# Proof, conjunction, and Yes-condition citizenship and work-authorization wordings mapped to a saved fact (Track 222)

Found 2026-12-11 (Track 214's rechecker; fixed by Track 222).
No saved value and no candidate detail is recorded here.

What happened:
Track 214's rechecker found that the deterministic mapper used a saved citizenship or work-authorization answer for three wording families the saved status does not settle.
A question asking whether the candidate can provide proof or documentation of U.S. citizenship mapped to `us_citizen`, although doc 014 says proof of U.S. citizenship is something no saved answer settles.
"Please respond "yes" if you are a U.S. citizen and live in Texas." mapped to `us_citizen`, ignoring the added residence condition.
"Are you legally eligible for employment in the United States? Select yes only if you can provide proof of eligibility upon hire." mapped to `authorized_to_work` for the U.S., ignoring the condition on Yes.
Answering any of these from the saved status could send an answer the candidate never gave.

Cause:
1. `citizenship()` in `packages/agent/src/standard-question-mapper.ts` maps any Yes/No naming U.S. citizenship to `us_citizen` (or, in the export branch, to `us_person`) with no check for a proof ask or an added condition.
2. Track 199's `askedAfterRequirement` narrows the DLH requirement-shaped paraphrase to its asked sentence, which names only citizenship, so the multi-group hold no longer applies to it.
3. The Track 62 rule (`AUTHORIZED_TO_WORK` / `ELIGIBLE_TO_WORK` / `AUTHORIZATION_TO_WORK` in `packages/agent/src/question-mapper.ts`) reads the whole text, so a trailing "Select yes only if …" instruction and a "provide verification of … authorization to work" ask still reach `authorized_to_work`; Track 214's leading-question reader correctly declines these, and the old rule answers them.

Wording families and their pre-fix keys (a read-only probe of the pre-fix code and the implementer's pre-fix run of the Track 222 corpus, posting country US):
1. Proof or documentation asked: "Are you able to provide proof of U.S. citizenship?", "Can you provide documentation of U.S. citizenship?", "Can you provide proof of citizenship?", "Citizenship: Are you able to provide proof of U.S. citizenship?", "Proof of U.S. Citizenship", "You may be required to provide proof of U.S. citizenship.", and the requirement-shaped paraphrase "This position requires government security clearances. You may be required to provide proof of U.S. citizenship. Are you able to provide proof of U.S. citizenship?" reached `us_citizen`.
2. AeroVironment's "Can you provide documentation for the ITAR and EAR requirement above?" reached `us_person` as a short label and `us_person_export_controls` with its whole preamble.
3. "Can you provide verification of both your identity and authorization to work in the United States, to the extent required by law?" reached `authorized_to_work` for the U.S.
4. Citizenship joined to another condition: "Please respond "yes" if you are a U.S. citizen and live in Texas.", "Are you a U.S. citizen and a Texas resident?", "Are you a citizen of the United States and over 18?", "Are you a U.S. citizen living in Texas?", "I am a U.S. citizen and reside in Texas.", and "Are you a US citizen and do you reside in the state of Texas?" reached `us_citizen` ("U.S. citizenship question.").
5. A condition on Yes: "Are you legally eligible for employment in the United States? Select yes only if you can provide proof of eligibility upon hire." and "Are you authorized to work in the United States? Select yes only if you can provide proof upon hire." reached `authorized_to_work` for the U.S. ("Work-authorization question scoped to US.").
6. A status list asked as a proof question ("Can you provide proof of one of the following statuses?" with a U.S. citizen option) was resolved from the saved citizenship by `citizenStatusListResolution`.

Real-DB search (2026-12-11, read-only; labels and run ids only, never a value):
- Baseline `questions:recheck --profile real` dry run before the fix: "open pauses: 783; would be answered by saved answers: 0 …; skipped …: 56; still open: 727, of which would reach AI review: 646".
- 314 distinct work-authorization and citizenship labels in stored runs were mapped before and after the fix; only Axon's verification question (and its United Kingdom variant) changes, from `authorized_to_work` to unmapped.
- Axon's verification question appears on runs <run id>, <run id>, <run id>, <run id> (cancelled; the field was an open pause) and <run id> (paused-needs-input, updated 2026-12-09; the field was chosen from `authorized_to_work`), so <run id>'s next continue asks the candidate it.
- The stop re-check dry run after the fix answers no stop it did not answer before (0 in both); it refreshes one open stop's stale link: AeroVironment run <run id>'s ITAR and EAR documentation question (a clipped preamble label whose kept whole text ends with the question) loses `us_person_export_controls` and becomes unmapped.
- The real DLH text, "If your position requires a security clearance, are you able to provide proof of U.S. Citizenship? …", the Greenhouse "documentation (including proof of citizenship and NDA signature) … I acknowledge" checkbox, and Proofpoint's proof question were already held and are unchanged.
- The Texas and "Select yes only if" wordings do not occur in stored runs.

Fix (Track 222):
`withProofAndConditionHolds` in `packages/agent/src/proof-and-condition-holds.ts` runs on every result of `DeterministicQuestionMapper.map` (the rules moved to a private `mapRules`; its recursive re-reads still go through `map`).
It only ever changes a MAPPED result for `us_citizen`, `us_citizen_or_permanent_resident`, `us_citizen_or_national`, `us_person`, `us_person_export_controls`, `authorized_to_work`, or `unrestricted_us_work_authorization`, and it reads the question inside the planner's pause wrapper, never an AI review note.
A question asking whether the candidate can provide proof, documentation, or verification, a label naming only the proof, and a statement with no question that only names providing proof become UNMAPPED with a "(Track 222)" reason.
An answering instruction that sets a condition on Yes becomes AMBIGUOUS.
A citizenship clause in the question sentence joined by "and" to anything but another status, or followed by where the candidate lives, becomes AMBIGUOUS.
`citizenStatusListResolution` in `packages/agent/src/work-authorization-wordings.ts` never resolves a status list whose question asks for proof (`asksForProof`).
A notice that proof will be required beside a plain question, a list or Yes-clause instruction beside a proof notice, an export-control status list's notice, and Track 214's kept wordings keep their mapping.

Decision:
UNMAPPED for a proof ask is how Proofpoint's proof question was already handled, and it is safe: the AI pause review refuses citizenship and work-authorization keys and statement-of-fact wordings, span answering puts them in tier A, and question memory never saves a label naming citizenship.
Docs 014 and 141 settle the proof question: a saved status is not the ability to document it, so proof of eligibility upon hire (Form I-9 documents) is not entailed by a saved work-authorization answer.
AMBIGUOUS for a condition on Yes and for conjoined citizenship follows the manager's instruction and Track 202's holds of two-part statements of fact.
A post-filter keeps every non-MAPPED result and every other key exactly as the rules returned it.

Regressions: `testing-harness/agent/held-question-corpus-track222.test.ts` (`pnpm test:agent`) and `testing-harness/agent/proof-and-condition-holds-track222.integration.test.ts` (`pnpm test:memory`); the Track 214 corpus's Texas and Select-yes-only-if pins now expect the Track 222 hold.

Not changed here:
- "Are you at least 18 years or older? If no, you may be required to provide authorization to work." still maps to `authorized_to_work` for the U.S.
- Work-authorization conjunctions ("authorized to work in the U.S. and located in …") and an "or" after citizenship ("a U.S. citizen or over 18") are not covered.

## Refuted causes
- Track 214 introduced the over-mapping. Evidence: `track214WorkAuthorizationReading` returns null for the Texas and Select-yes-only-if wordings (held-question-corpus-track214.test.ts), the Texas wording maps with explanation "U.S. citizenship question." (standard-question-mapper.ts `citizenship()`), and the conditioned wording with "Work-authorization question scoped to US." (the Track 62 rule).
- The real DLH question was answered from the saved citizenship. Evidence: its stored text "Some positions with DLH require government security clearances. …" maps AMBIGUOUS (multi-group) in a read-only replay on 2026-12-11; only the requirement-sentence paraphrase and the standalone question mapped.

fixture: modelled
Live confirmation pending; the bug stays open until a live run shows one of these questions held.
