# GRVTY eligibility, clearance type, citizenship, and signed statement questions were held

Run <run id> (GRVTY's "AI Scientist Intern" on Greenhouse, 2026-12-07) paused on five fields, and the AI pause review left all five for the candidate.
Each was a deterministic planner pause with no basis and no key before the AI review ran.

## The fields, what they ask, and why each paused

- question_8829576009 "Employment Eligibility Information" (Yes/No list): its description asks "Are you authorized to work in the United States for any employer? *".
  The collector appends a description only when it ends in "?", and this one ends in a required marker, so the label stayed the bare heading and the mapper left it unmapped.
  "For any employer" is the unrestricted proposition (Track 125), so it is answered only through `unrestricted_us_work_authorization`, whose resolver needs an explicit saved citizenship basis for Yes.
- question_8829578009 "Security Clearance Type" (No Clearance, Public Trust, Secret, Top Secret, TS/SCI, and two polygraph levels): its description asks for the level of clearance held today.
  The mapper read only a type list whose wording has a hold verb ("What type of clearance do you currently have?"), so the bare title was held as not asking whether a clearance is held.
  A saved No to holding a clearance picks "No Clearance"; a saved Yes leaves the level to the candidate.
- question_8829584009 "This position requires U.S. citizenship pursuant to a government contract. Are you a U.S. citizen?" (Yes/No list): the requirement sentence's "government" and "position" with "contract" also matched the government-service group, so the question was held as combining several saved answers.
- question_8829579009 "Affirmation" and question_8829580009 "Authorization and Acknowledgement" (text boxes): each description is a statement the typed name signs.
  Affirmation: an at-will acknowledgment, an accuracy certification ("By signing above, I certify …"), a notice of background investigations and reference checks, and consent to collect and use the submitted information for considering the candidate ("By typing my name above, I give my consent and authorization …").
  Authorization and Acknowledgement: an accuracy certification ("By typing my name above, I certify and affirm …"), an at-will notice worded "If I am hired, I understand …", and a binding arbitration agreement.
  The collector appends only question descriptions, so the recognized labels were the bare headings and no signature rule saw a statement.
  Separately, the first-person-fact veto read "If I am hired, I understand …" as a statement of fact about the candidate.

## Fix (Track 199)

- The collector drops a trailing required marker from a Greenhouse description before its "?" check, and gives a short typed text box its whole description when that description says typing the name or signing signs it.
- `anyEmployerAuthorizationQuestion` reads "Are you authorized to work in the United States for any employer?" (alone or after a short heading) as the exact unrestricted wording, and other "for any employer" wordings as near misses that hold.
- `mapStandardQuestion` reads the Yes/No question after a requirement sentence when the whole text combines several groups and that question names one group alone.
- A list titled only by the clearance type or level maps to `holds_security_clearance`, so a saved No picks the one plain none option and a saved Yes waits.
- `standingFieldDecision` signs a typed box under a signed statement with the saved legal name only when the standing settings accept the whole statement (no fact, marketing, AI, or biometric veto, not clipped), and logs the whole statement; otherwise it pauses with `SIGNED_STATEMENT_QUESTION`.
- `factGroupsOf` removes a conditional hiring clause ("If I am hired, …") before the first-person-fact pattern only.

Regressions: `testing-harness/agent/held-question-corpus-track199.test.ts`, `testing-harness/domain/signed-statements-and-any-employer-track199.test.ts`, `testing-harness/browser-worker/signed-statements-track199.test.ts`, and the Greenhouse fixture's `?signed=1` scenario in `testing-harness/browser/greenhouse-fixture-run.ts`.
Confirmed live 2026-12-07 (automatic retry after merge <run id>; events in the real DB, read-only): GRVTY job <run id> was retried after the Track 199 fix at 23:18:42Z, and run <run id> (created 23:43:34Z) chose question_8829576009 from `unrestricted_us_work_authorization`, question_8829578009 from `holds_security_clearance`, and question_8829584009 from `us_citizen`, filled question_8829579009 under standing consent (both settings) and question_8829580009 under standing consent (attestations), was approved by the auto-submit policy at 23:43:38Z, and moved APPLYING to SUBMITTED "Submitted with confirmation" at 23:44:50Z.

fixture: modelled (question texts read from the public Greenhouse boards API on 2026-12-07; GRVTY's page DOM was not captured)

## Refuted causes

- The saved citizenship, work-authorization, and clearance facts were missing, revoked, or not reusable. Evidence: read-only fact metadata on 2026-12-07 (keys present, active, reuse_policy auto, source user).
- Greenhouse's `<id>-description` block was not reachable on GRVTY's board. Evidence: run <run id>'s decision for question_8829577009 reads "visa requirement status: will you now or in the future require visa sponsorship?".
- The standing attestation or data-consent setting was off for the run. Evidence: both setting flags were 1 in the run's environment (flag names checked 2026-12-07).
- The AI pause review overrode a deterministic answer. Evidence: run <run id>'s decisions for all five fields are planner pauses with no basis and no key, reproduced by DeterministicQuestionMapper (AMBIGUOUS/UNMAPPED) before any AI review.
- The signature rule refused GRVTY's statements. Evidence: the recognized labels were only "affirmation" and "authorization and acknowledgement" (run <run id> decisions), so no rule saw a statement.
