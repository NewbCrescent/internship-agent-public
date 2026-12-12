# An AI review note on a held question was mapped, so a confidentiality acknowledgment read as AI screening consent

Found 2026-12-12 (manager triage; fixed by Track 234).
No saved value and no candidate detail is recorded here.

What happened:
At Arkansas Blue Cross (Workday), runs <run id> (job <run id>) and <run id> (job <run id>) held "This position requires confidentiality. Do you acknowledge that you would be able to maintain confidentiality if offered this position?" (select: Select One, Yes, No).
`pnpm run:questions --profile real --run <run id>` said its answer "would be saved as consents to ai screening or ai-assisted review of applications", the `ai_screening_consent` key.
An answer to a job-confidentiality acknowledgment filed as the candidate's AI screening consent would be a candidate fact with the wrong provenance and scope, and could later answer a real AI screening question.

Cause:
1. `pnpm run:questions` reaches `planPauseMemory` (`packages/agent/src/question-answers.ts`) through `openPauseRoute` (`packages/agent/src/answer-inbox.ts`), which calls `DeterministicQuestionMapper.map` on the stored pause question; no model, alias, or saved answer is involved.
2. The stored pause question is the planner's wrapper followed by the AI pause review's note: `How should "…" be answered? AI review: Candidate must decide whether they can maintain confidentiality if offered this position.` (`note()` in `packages/agent/src/pause-review.ts`).
3. `mapRules` passed the whole text, note included, to `aiConsentTopic` (`packages/domain/src/standing-consent.ts`): "acknowledge" met the consent shape, the note's own "AI review" met the AI mention and the screening verb, and "position" met the screening object.
4. Independently of the note, the screening object accepted role, job, position, and requirements, so acknowledgments about the job's own AI work ("I understand this role involves evaluating AI models for accuracy.") read as AI screening consent.

Real-DB search (2026-12-12, read-only; ids only, never a value):
- The active `ai_screening_consent` fact <run id> and `ai_interview_recording_consent` fact <run id> come from the candidate's profile statement of 2026-12-05, not from a question.
- No row of `candidate_question_aliases` targets either AI consent key.
- The five aliases whose wording names confidentiality (<run id>, <run id>, <run id>, <run id>, <run id>) target `non_solicitation` restrictive-covenant agreements and are unrelated.
- Facts saved from a pause question carrying an AI review note: <run id> (`work_arrangement`, global) and <run id> (`authorized_to_work`, US); both are listed for the manager's review in Track 234's report.
- Of 7296 stored pauses carrying an AI review note, stripping the note changes the saving route of 666, and 493 were routed to `ai_screening_consent` only because of the note.

Fix (Track 234):
`withoutPauseReviewNote` in `packages/agent/src/question-mapper.ts` cuts the AI pause review's note off a pause question, and `DeterministicQuestionMapper.map` maps the question without the note for every rule.
`aiConsentTopic` needs the application or the candidate as the object of the AI screening, and a sentence saying what this role, position, job, or internship involves, includes, requires, entails, works on or with, or focuses on is not an AI screening consent.

Decision:
The confidentiality acknowledgment is AMBIGUOUS, so its answer is used for this run only and never saved under any key.
It is a statement about the candidate's ability, and AGENTS.md's list of statements the agent may sign does not name confidentiality, so the standing settings never sign it (doc 134).
No new fact key and no new attestation group are added.
Both changes only narrow what the saved AI consent answers; auto-submit is never widened.

Regressions: `testing-harness/agent/held-question-corpus-track234.test.ts` (`pnpm test:agent`) and `testing-harness/domain/ai-consent-topic-track234.test.ts` (`pnpm test:domain`).

Not changed here:
- "Please provide your high school graduation date." maps to `graduation_date` even without a note.
- `run:questions` and the inbox say "would be saved as …" for standard-answer keys that `run:answer` uses once and never saves.

Live-confirmed 2026-12-12: pnpm run:questions --profile real --run <run id> shows the confidentiality question as "this run only", no longer saved as AI screening consent.

## Refuted causes
- A saved alias in the real database maps the confidentiality wording to ai_screening_consent. Evidence: read-only query 2026-12-12: candidate_question_aliases has no row with fact_key ai_screening_consent or ai_interview_recording_consent, and its five confidentiality-wording rows target non_solicitation.
- A model mapping chose the key. Evidence: the pause of run <run id> has suggestedKey null, openPauseRoute calls no model, and DeterministicQuestionMapper alone reproduces ai_screening_consent from the stored pause question (read-only replay 2026-12-12).
- The confidentiality label itself matches the AI screening rule. Evidence: aiConsentTopic(label) is null and the mapper returns AMBIGUOUS for the bare label and for the wrapper without the note (read-only replay 2026-12-12).
- The standing attestation setting would sign it. Evidence: standingStatementDecision(label, both settings on) is none (replay 2026-12-12; doc 134, Track 180).
- An answer to it would already have been saved under ai_screening_consent. Evidence: ai_screening_consent is in STANDARD_ANSWER_KEYS, so answerCandidateQuestion (packages/agent/src/candidate-service.ts) uses such an answer once and never saves it; the only active ai_screening_consent fact <run id> has the candidate's 2026-12-05 profile statement as its source.

fixture: captured 2026-12-12 (the stored pause records of runs <run id> and <run id>, read-only; tests use fictional names)
Live confirmation pending: the bug stays open until run:questions shows the question as used for this run only.
