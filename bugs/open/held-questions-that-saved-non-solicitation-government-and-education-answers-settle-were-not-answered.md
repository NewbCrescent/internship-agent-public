# Held questions that saved non-solicitation, government, and education answers settle were not answered

A scout pass on 2026-12-11 found held questions whose answers follow strictly from the candidate's saved answers, and the mapper left each one unmapped or ambiguous.

Agreement lists naming non-solicitation (the mapper returned AMBIGUOUS, "asks about an agreement or detail the saved answers do not cover"):
- Dairyland (run <run id>): "Have you signed an agreement with a current/previous employer containing a provision relating to assignment of rights to inventions, confidentiality of information, non-competition or non-solicitation?" (Select One | Yes | No).
- Zoetis (run <run id>): "Are you bound by a continuing confidentiality or patent agreement or any agreements that contain a restrictive covenant including a non Compete, Non-Solicitation or Non-Disclosure?" (Select One | No | Yes).
- Boston Scientific (run <run id>): "Have you signed a confidentiality, non-competition, non-solicitation, invention or other restrictive agreement in favor of any other employer?" (Yes | No).
- HPE (run <run id>): "Have you signed or accepted any agreement with a current or prior employer that includes restrictions on competition or solicitation, including, but not limited to, non-competition agreement, non-disclosure agreement, non-solicitation agreement, or are you otherwise subject to restrictions that may affect your ability to fulfill responsibilities of this HPE role?" (Select One | Yes | No).
- Cooper Standard (run <run id>): "Have you signed a Non-compete, Non-solicitation, Confidentiality or other agreement with a current or prior employer that has restrictive covenants? If yes, a copy will be requested during the interview process." (Select One | Yes | No).

Government service:
- Corvane (run <run id>): "Are you, or have you been in the last 2 years, a “Covered DoD official”?" (Yes | No); the mapper's Department of Defense group returned AMBIGUOUS ("Only concerns about Department of Defense work are saved").
- Amplify (runs <run id> and <run id>): "Do you currently work or have you in the past 24 months worked for a local educational agency/school district or a state education agency?" (Yes | No); UNMAPPED.

Education completion:
- RaceTrac (runs <run id> and <run id>), Wex (run <run id>), and Crane (run <run id>): "Do you have a high school diploma or GED?" (Select One | Yes | No); UNMAPPED.
- Marmon (runs <run id> and <run id>): "Have you completed your undergraduate or graduate degree?" (Select One | Yes - Undergraduate | Yes - Graduate | No - Undergraduate in progress | No - Graduate in progress); UNMAPPED.

Cause: the covenant rule held every question naming an agreement kind beyond non-compete and non-solicitation, even a list that any one saved, still-active agreement makes true; the Department of Defense group read only concerns about defense work; a school district or state education agency was not read as a government body; and no rule read education-completion questions.

## Fix (Track 216)

An agreement list naming non-solicitation among the kinds it asks about maps to `non_solicitation` as broader: only the saved non-solicitation Yes answers it, and only while the saved end date is ahead (`agreementListNamingNonSolicitation` in `packages/agent/src/standard-question-mapper.ts`).
A covered DoD official maps to the built `government_or_military_service_ever` as narrower (`coveredDodOfficial`), and so does employment by a school district or a local or state education agency (`EDUCATION_AGENCY`): only the saved No to both government employment and military service answers them.
A high-school-diploma-or-GED question takes Yes from any saved highest level of education completed, and a degree-completed list takes its one undergraduate-in-progress option only for a saved high-school level with a bachelor's degree and a graduation date still ahead (`packages/domain/src/education-completion.ts`, read through `factOption`).
The technical note is docs/technical/10-candidate-memory-policy/141 (Track 216).

Decision rules:
- A wording asking whether an agreement restricts, prevents, limits, or affects this job or the ability to work keeps today's AMBIGUOUS result, and so do a date or duration detail, a negation, a relative, this employer, and only the current employer.
- A covered DoD official or education-agency question about a relative never reads the candidate's government answers.
- A plain "Do you have a high school diploma?" without the GED or equivalency alternative stays with the candidate.

Dropped (they stay candidate questions):
- OCLC (runs <run id> and <run id>): an agreement or restriction "which may prevent you from working at OCLC", also naming confidentiality and trade secrets; the manager's independent verifier refuted it, and `covenantQuestion` deliberately treats such mixed-covenant wording as ambiguous.
- GDIT (run <run id>): agreements "that could restrict your ability to work for GDIT"; the same restrict-the-job shape.
- Verizon (run <run id>): "any agreement that could restrict or prevent you from working at Verizon"; not strictly entailed.
- Carnival (run <run id>) and ABB (run <run id>): restrict-the-job wordings mixing confidentiality and other contractual obligations; the mixed-covenant ambiguity is not loosened.
- GDIT (runs <run id> and <run id>): foreign, state, or local government laws; a foreign government is not covered by the saved government employment answer.
- Thrivent (run <run id>): the highest-education list offers "Some College, no degree", which Tracks 141 and 205 hold by design.
- NISC (run <run id>): "most recently completed form of education" is not the highest level, and its "Other" option could fit.

Regressions: `testing-harness/agent/held-question-corpus-track216.test.ts` (`pnpm test:agent`), `testing-harness/domain/education-completion-track216.test.ts` (`pnpm test:domain`), `testing-harness/browser-worker/education-completion-track216.test.ts` (`pnpm test:browser-worker:fast`), and `testing-harness/agent/saved-answer-entailments-track216.integration.test.ts` (`pnpm test:memory`).

Pending live verification: the manager's `pnpm questions:recheck --profile real` (dry run, then `--apply`) answers the KEEP stops and leaves the dropped ones open.

fixture: captured 2026-12-11 (the stored pause labels and options of the runs named here, read read-only; the tests name fictional companies)

## Refuted causes

- The Corvane label lost its curly-quoted term ("text"). Evidence: run <run id>'s stored pause label reads “Covered DoD official” intact; the mapper's dod group returned AMBIGUOUS.
- Thrivent's "High School diploma or equivalent" option was not matched. Evidence: run <run id>'s stored pause carries suggestedKey highest_education_completed with heldByRule, and HIGH_SCHOOL_OPTION matches the option; the list's "Some College, no degree" holds it by Track 141's rule.
- An agreement question that defines any non-solicitation agreement as included is answered Yes from the saved non-solicitation. Evidence: the manager's independent verifier (2026-12-11) refuted OCLC runs <run id> and <run id>: the question asks whether an agreement may prevent working there, which the saved restricts-this-job No contradicts.
- GDIT's foreign, state, or local government question is settled by government_employment_ever. Evidence: docs/technical/10-candidate-memory-policy/131 (Track 162) states the fact does not cover a foreign government.
