# Workday text boxes that dropped a typed answer were saved empty

Found 2026-12-01 (Track 122, Copart <run id> and PTC <run id>).
Run ids are the held runs' first eight characters; no saved value or rule text is recorded here.

Causes:
1. Copart <run id>'s "What is your desired compensation?" and PTC <run id>'s "What are your annual salary expectations?" were filled from the salary rule's text answer for a posting that states no pay; the Workday adapter typed it with one `fill` and never read the box back, so the walk clicked Save and Continue on an empty box and Workday reported the field required.
2. The likely cause is a numbers-only Workday box that drops non-numeric text (UMB's "What is your targeted salary range?" took the same text answer without an error); this is modelled, not captured.

Fix (Track 122): the Workday adapter's text fill leaves the box and reads it back; an empty box is typed once more, and a box still empty throws FieldUnfillable ("the box did not keep the text (it may take only numbers)"), so the walk pauses on the field with its own label before any save; a candidate's answer to that pause then wins over the saved fact or rule on the next walk.
Regressions: the text-box case in `testing-harness/browser-worker/run-lifecycle.integration.test.ts` and scenario (e) of `pnpm test:browser:workday-later-pages`.

Not fixed here:
- The salary rule never invents a number, so these questions wait for the candidate's own number.
- Copart <run id> also typed a saved Yes/No fact's text into its optional "If the above answer is Yes, which …" follow-up boxes; a separate defect, not filed here.

fixture: captured 2026-11-30 for the input markup (Copart trace fill log: a plain `input type="text"` with `aria-required="true"`) and the empty box (screencast); the numbers-only behaviour is modelled.

Resolved once a live Workday run pauses on, or keeps, a typed salary answer before Save and Continue.

## Refuted causes
- The compensation field was not read or not planned. Evidence: run <run id>'s decisions fill it from salary_expectation and trace …20-02-28-742Z-2 has the fill call at t=234948.
- The box is a Workday widget the walker misses (not a text input). Evidence: the same fill call resolved to `<input type="text" aria-required="true" id="primaryQuestionnaire--ded8cb16da7310017a52dbdc6c020005">`.
