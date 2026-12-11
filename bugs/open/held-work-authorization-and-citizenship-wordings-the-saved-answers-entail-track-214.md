# Held work-authorization and citizenship wordings the saved answers entail (Track 214)

Runs <run id>, <run id>, <run id>, <run id>, <run id> (two questions), <run id>, <run id>, <run id>, and <run id> held work-authorization and citizenship questions that the saved U.S. citizenship, U.S. work authorization, U.S. sponsorship, and export-control answers strictly entail.
The held wordings were permanent legal authority to work in the United States, a clipped IRCA preamble whose whole text asks for unrestricted authorization, the any-employer wording with "currently", a "Work Status" list, an eligibility question before an E-Verify notice, a five-status list, a respond-yes-if-citizen instruction, working without requiring sponsorship, and an export-control status list.

Track 214 maps the wordings in `packages/agent/src/work-authorization-wordings.ts`, accepts "currently" or "presently" in the any-employer wording, lets an unrestricted whole text refine a clipped U.S. authorization label, and resolves citizenship status lists from the saved U.S. citizenship Yes (`usCitizenStatusList`, `packages/domain/src/citizen-status-list.ts`).
Proof and documentation questions, Etched's permit-qualified Yes, Signet's clipped No option, and Viavi's immigration-status text box stay with the candidate (`docs/technical/10-candidate-memory-policy/141-work-authorization-wordings-and-citizenship-status-lists-track-214-2026-12-11.md`).
Pending live verification.

fixture: modelled

## Refuted causes

- The saved answers were missing. Evidence: read-only fact metadata (2026-12-11) shows current user-sourced us_citizen (global), authorized_to_work (country:US) and requires_sponsorship (country:US) answers for automatic reuse.
- The Pacific Defense-style question needed a country, place, or company scope. Evidence: DeterministicQuestionMapper returned AMBIGUOUS "A negated statement is answered directly." for run <run id>'s label; run:questions shows the generic AMBIGUOUS wording.
- The IRCA question was unmapped. Evidence: run <run id>'s clipped label maps authorized_to_work@country:US and its whole text maps unrestricted_us_work_authorization; reconcileFullQuestion's disagreement made it AMBIGUOUS.
- The E-Verify eligibility wording was unknown. Evidence: run <run id>'s whole text maps authorized_to_work@country:US; only the clipped label's eligibility match is vetoed by "federal" in the notice.
- The sponsorship regex covered "requiring sponsorship". Evidence: SPONSORSHIP matches `\b(?:require|need)`, which "requiring" does not contain; the question fell to the standard mapper's "visa status" hold.
