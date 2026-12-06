# A work-authorization notice whose options are only sponsorship answers was held

Found 2026-12-05 (Track 180): Arkansas Blue Cross Workday runs <run id> and <run id> (tenant arkbluecross.wd1) stopped on "Application Questions 1 of 2" at `…b4a67588a3a91001044ea75149fa0001` "Applicants must be currently authorized to work in the United States on a full-time basis. AR BCBS will not sponsor applicants for work visas in this position now or in the future." with "The remembered answer is "Yes", which is not among the options".

The offered options are "Select One | I do not need any sponsorship | I do need sponsorship".

Cause: the mapper reads the notice as U.S. work authorization, because "authorized to work" comes before "sponsor" (the one asked first decides).
The saved authorization Yes is not an option, and `citizenAuthorizationOption` finds nothing, because no option affirms authorization.
The candidate also saved No to U.S. sponsorship, which makes "I do not need any sponsorship" true, but nothing connected the authorization answer to the sponsorship answer.

Fix (Track 180): `usNoSponsorshipSettles` (`packages/agent/src/saved-answers.ts`) marks a resolved U.S. authorization Yes `usNoSponsorship` in `resolveFields` when a U.S. sponsorship No is saved for automatic reuse, and the planner (`packages/browser/src/autofill-planner.ts`) picks the one denial `sponsorshipListOption` (`packages/domain/src/fact-options.ts`) finds in a list whose every offered option is a sponsorship answer, with the saved sponsorship answer as the basis.

Not fixed here, with reasons:

- `…0004` "This position requires confidentiality. Do you acknowledge that you would be able to maintain confidentiality if offered this position?" stays the candidate's question.
  `INTERNSHIP_AGENT_SIGN_ATTESTATIONS` signs the acknowledgments AGENTS.md lists (at-will, privacy or applicant notice, temporary internship, equal-opportunity statement), and this is none of them.
  It does not acknowledge a notice; it asks the candidate to affirm their own future conduct, which is the candidate's answer, and widening the setting is a plan-and-approve change.
- `…eac21859d0001` "What are your salary requirements for this position?" offers annual salary bands and stays held by rule; the salary rule gives no band (Track 159), and the salary policy is an open candidate item.

Regressions: `testing-harness/domain/track180-application-questions.test.ts` (`pnpm test:domain`), the Track 180 describe in `testing-harness/browser-worker/recognition-planner.test.ts` (`pnpm test:browser-worker:fast`), and `testing-harness/agent/arkansas-application-questions-track180.integration.test.ts` (`pnpm test:memory`).

fixture: modelled (from the stored pause records and decisions of arkbluecross.wd1 runs <run id> and <run id>, read 2026-12-05; no DOM captured; stays open until a live run confirms)

## Refuted causes

- No saved authorization answer. Evidence: the pause names the saved Yes as not among the options (stored pause question on both runs).
- The citizenship option rule (Track 62) should pick it. Evidence: no offered option affirms authorization, so `citizenAuthorizationOption` returns null.

## Live confirmation pending

`pnpm questions:recheck --profile real` should list this question on both runs; a live continue that Workday accepts confirms the fix.
