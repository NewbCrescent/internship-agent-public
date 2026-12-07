# Clearance requirements without a security word mapped to U.S. citizenship alone

Found 2026-12-07 (Track 199's rechecker; fixed by Track 200).
No saved value and no candidate detail is recorded here.

What happened:
Track 199's rechecker found that "This position requires U.S. citizenship and an active clearance. Do you meet these requirements?" maps to `us_citizen`.
Answering a clearance requirement from citizenship alone could send a wrong statement of fact.

Cause:
1. `groupsOf` in `packages/agent/src/standard-question-mapper.ts` counted a clearance group only when `CLEARANCE_CONTEXT` also matched (security, secret, TS, SCI, government, federal, DoD, public trust, a Q or L clearance, or a clearance type, level, or status).
2. A clearance worded without one of those words ("an active clearance", "must hold a clearance", "the ability to obtain a clearance", "clearance eligibility") was no clearance group, so a text that also named citizenship had the citizenship group alone and `citizenship()` mapped it to `us_citizen`, `us_person`, `us_citizen_or_permanent_resident`, or `us_person_export_controls`.
3. The "(Requires U.S. Citizenship)" note is removed only when the clearance group matched, so "Do you hold an active clearance (Requires U.S. Citizenship)?" also mapped to `us_citizen`.
4. A clearance level or a polygraph named without the word "clearance" ("Are you a U.S. citizen holding an active TS/SCI with polygraph?") never set the clearance group either, so it mapped to `us_citizen` too.

Wording families that mapped to a citizenship fact before the fix:
1. An adjective and a clearance beside citizenship: "active", "current", "interim", "existing", "valid", "final", or "Confidential" clearance.
2. Hold, possess, maintain, obtain, acquire, receive, or eligible for a, an, or any clearance.
3. "Clearance eligibility".
4. A bare "a clearance" with no verb or adjective ("Are you a U.S. citizen with a clearance?").
5. A level or a polygraph without the word clearance ("… active TS/SCI with polygraph?", "… an active Top Secret?").
6. A clearance question whose citizenship is only the "(Requires U.S. Citizenship)" note, when the clearance has no context word.
Wordings with "security", "Secret", "TS", "SCI", "government", "federal", "DoD", or "public trust" beside "clearance" already held.

Real-DB search (2026-12-07, read-only, run ids, keys, field ids, and labels only, never a value):
The search read every browser run's decisions and pauses and the active fact aliases of the real profile's database.
It found 432 decisions answered from a citizenship-family key (`us_citizen`, `us_citizen_or_permanent_resident`, `us_citizen_or_national`, `us_person`, `us_person_export_controls`, `unrestricted_us_work_authorization`), 107 of them with a recoverable label, and 0 active fact aliases to a citizenship-family key with a clearance wording.
No labelled decision, no held question suggesting a citizenship-family key, and no alias names a clearance, a clearance level, or a polygraph.
Decisions store a field label only rarely, so two decisions in submitted runs have no recoverable label and need manual review:
- Run 2ab0fb87-6819-4e99-a7f0-2c9976f37cbd (Divergent Technologies, "Summer 2027 Engineering Intern"), field `question_17814726008`, key `us_person_export_controls`.
- Run 29986580-39f8-43f9-a2ae-cfa90a995b71 (QTS, "Summer 2027 Internship: Software Engineering & DevOps"), field `Application Questions::formField-a5976e28180410015d169e66d96f0000`, key `us_citizen`.

Fix (Track 200):
`HELD_CLEARANCE` and `NON_SECURITY_CLEARANCE` (`namesSecurityClearance`) count a clearance held, kept, or obtainable as a clearance group, but never a medical, customs, school, or "clearance to work" wording.
A guard at the top of `citizenship()` (`CLEARANCE_WORDS`) holds any citizenship question that also names a clearance, a clearance level (Secret, TS, SCI, public trust), or a polygraph.
Kept on purpose: Track 199's rule still maps "This position requires U.S. citizenship and an active clearance. Are you a U.S. citizen?" to `us_citizen`, because the question asked after the requirement sentence names citizenship alone.

Regressions: `testing-harness/agent/held-question-corpus-track200.test.ts` (`pnpm test:agent`).

Not fixed here:
- `question-mapper.ts`'s authorized-to-work branch is not guarded against a clearance, so "Are you authorized to work in the U.S. and do you hold an active security clearance?" may map to `authorized_to_work` (unverified).

fixture: modelled (synthetic wordings; no held run carried one of these wordings, so live confirmation is pending)

## Refuted causes
- Track 199's requirement-preamble narrowing produced the us_citizen mapping. Evidence: "Are you a U.S. citizen with an active clearance?" has no requirement sentence and mapped to us_citizen on the pre-fix code (held-question-corpus-track200.test.ts run before the source change, Track 200 implementer report), and narrowing runs only when several groups match.
- A saved question alias routed clearance wordings to a citizenship fact. Evidence: read-only query of candidate_question_aliases on 2026-12-07: 0 active fact aliases to a citizenship-family key with a clearance wording.
- A real held clearance question was mapped to a citizenship fact. Evidence: the same read-only query found no pause suggesting a citizenship-family key whose label names a clearance, level, or polygraph.
