# A candidate signature date box with no signature box beside it was held

Found 2026-12-11 (Track 219) on Piper Sandler's Workday application (run <run id>, status paused-needs-input): the pause "Candidate Signature Date" (field kind date, on the "Application Questions" step) waited for the candidate, with span check "model: new information".
Eighteen earlier cancelled Workday runs of the same application show the same pause.
The step's only signing field is a "Policy Statements … sign where indicated" text area, which `isSignatureLabel` does not accept, and the date box's label missed the anchored `SIGNATURE_DATE` pattern in `packages/domain/src/standing-consent.ts`.
So `standingFieldDecision` (`packages/browser/src/standing-fields.ts`) never dated it under `INTERNSHIP_AGENT_SIGN_ATTESTATIONS=1`, which signs electronic signatures with today's date (AGENTS.md).
`isSignatureLabel` also accepted "Candidate Signature Date" (its pattern allows a "candidate" prefix before "signature"), so a text box with that label would have been typed the candidate's name.

Fix (Track 219, awaiting live confirmation).
`isNamedSignatureDateLabel` recognises a label naming the candidate's, applicant's, or "your" own signature date, `isSignatureDateLabel` accepts it, so `isSignatureLabel` refuses it, and `standingFieldDecision` dates such a box with today's local date under the attestation setting even with no signature box on the form.
A plain "Date", "Signature Date", or "Date signed" still needs a signature box beside it.
Regressions: `pnpm test:domain` (`testing-harness/domain/signature-date-track219.test.ts`) and `pnpm test:browser-worker:track219` (`testing-harness/browser-worker/held-questions-track219.test.ts`), both failing on the code before Track 219.
Stays open until a live continue or retry of the Piper Sandler run dates the box: the stop re-check does not settle a standing basis, and the run also holds on another question.
The "Policy Statements … sign where indicated" text area is not recognised as a signature box; that is not in this fix.

fixture: captured 2026-12-11 (labels, field kinds and option lists from the stored pauses and decisions of run <run id>, read read-only; the tests use fictional values)

## Refuted causes
- The date box was not read. Evidence: run <run id>'s decisions hold the field with action pause and its pause records field kind date.
- A signature box on the form would have dated it. Evidence: the step's only signing field is the "Policy Statements … sign where indicated" text area, which `isSignatureLabel` does not accept, so the old `signed` condition was false regardless of the label.
