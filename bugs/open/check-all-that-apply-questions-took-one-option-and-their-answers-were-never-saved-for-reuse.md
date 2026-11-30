# Check-all-that-apply questions took one option and their answers were never saved for reuse

Found 2026-11-30 by the candidate in the answer inbox (Track 110): two held Amplify runs on jobs.ashbyhq.com (<run id> and <run id>) wait on Ashby checkbox groups that ask which programming languages, and which languages and ML frameworks, the candidate uses; each offers several options and "None of the Above".
The inbox showed each as a one-option choice, and the candidate asked whether it is not several checkboxes instead of one answer.
Causes, read in the code:
- Every checkbox group (field kind "checkbox" with two or more options) was planned as one option, and filled with one box checked and the others never unchecked, except Workday's group, which allowed exactly one (`autofill-planner.ts`, `chooseOption`, `chooseWorkdayCheckbox`).
- A held checkbox group's answer was not checked against its options at all (`answerForPause` took it as free text), and a continue chose one matching option or reopened the pause (`answeredPauseDecision`).
- The languages answer could never be saved: the question mapper's coursework rule reads "through coursework" as the coursework question, so the answer was used once, question memory would refuse a coursework topic too, and question memory matches only the same wording, so it could never answer the second Amplify wording.

Fix (Track 111): a question that takes several options carries `multiple: true`, its answers name several offered options separated by ";" ("Python; C++", "None of the Above" never combined), and a several-option `choose` decision carries `values`, which the filler makes the field show exactly, with read-back, on Ashby and Greenhouse checkbox groups, Lever named boxes, Greenhouse react-select multi lists, native multiple lists, Workday groups, and Oracle multi-select pill lists.
The candidate's answers to programming-language and ML-framework questions are saved as the `programming_languages` and `ml_frameworks` facts and reused on other check-all-that-apply questions of the same kind by checking every offered option that matches a saved item and nothing else; nothing matching pauses (a missing option is not a "None").
The answer inbox shows such a question as checkboxes, with "None of the Above" exclusive.
Docs: `docs/technical/09-resumes-and-browser-sessions/115-multi-select-questions-track-111-2026-11-30.md` and `docs/technical/10-candidate-memory-policy/121-saved-skill-sets-track-111-2026-11-30.md`.
Regressions: `testing-harness/domain/multi-select-track111.test.ts` (`pnpm test:domain`), the Track 111 blocks of `testing-harness/browser-worker/recognition-planner.test.ts` (`pnpm test:browser-worker:fast`), `testing-harness/agent/question-answers.test.ts`, `testing-harness/agent/question-answers.integration.test.ts` (`pnpm test:agent:answers:local`), `testing-harness/agent/answer-inbox.integration.test.ts` (`pnpm test:agent:answer-inbox:local`), `testing-harness/browser-worker/run-lifecycle.integration.test.ts` (`pnpm test:browser-worker:local`), the Ashby and Lever scenarios of `pnpm test:browser:greenhouse`, `pnpm test:browser:greenhouse-demographics` (`?tools=1`), `pnpm test:browser:workday-later-pages` (d), `pnpm test:browser:oracle-apply` (21, 22), and `testing-harness/browser/answer-inbox.spec.ts` (`pnpm test:browser`).

fixture: captured 2026-11-27 (the Ashby check-all-that-apply group's markup shape, from the stop evidence of Strava run <run id>; labels fictional; the checked state is modelled since the capture shows every box unchecked)
The Lever named-box (`lever-application.html?checkboxes=1`), Greenhouse react-select multi (`greenhouse-demographics.html?tools=1`), and Oracle multi-select pill (`oracle-ce-pills.html`, `__UNREAD__=1`) scenarios use modelled or bundle-derived fixtures.

Stays open until a live Ashby run checks two boxes of one group and the candidate's saved languages answer a second wording.

## Refuted causes

- The group's id being its first option's text is why the Amplify question is held. Evidence: run <run id> (created 2026-11-28T14:24Z, after the Track 83 merge <run id>) keys its group as ia-control-2 and is held the same way; run <run id> was created 2026-11-27T12:15Z with pre-Track-83 code.
