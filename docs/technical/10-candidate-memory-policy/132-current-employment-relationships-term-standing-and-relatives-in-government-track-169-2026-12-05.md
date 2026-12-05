# Current employment, relationships, summer class standing, and relatives in government (Track 169, 2026-12-05)

The candidate's words (2026-12-05): "lmaooo say yes then for [current venture]", "for employment if that was the standard", "dont' put co-founder", "put what I put in my resume", "as the title".
About class standing: "For 2027 summer, if I am turning in my resume that says graduation date 2028, then yes."
About relationships and outside activities: "no relationships with any company, [current venture] answer is no".
About a relative in government: a parent works in a U.S. public school as a non-official employee; only the boolean is stored, never the relative's name, school, or employer.

## Current employment

`current_employer` (text, global, saved only with `pnpm profile:facts`) names the employer the candidate counts as current employment.
It answers only while exactly one approved experience entry marked current names it (exact company identity, `savedCurrentRole` in `packages/domain/src/current-employment.ts`); an ended, pending, missing, or duplicated entry holds the question.
"Are you currently employed?" (`currently_employed`) answers Yes from it ahead of Track 165's complete-history rule.
Short current-employer wordings ("Current company", "Current or most recent employer", "Current or previous employer") answer the saved employer, and short current-title wordings ("What is your current or previous job title?", "Current job title", "Current position") answer the role on that entry (`current_job_title`, built at resolve time, never stored), so the title always follows the resume entry.
These wordings are resolved only once a current employer is saved (`resolveCurrentEmploymentQuestion`, called for unmapped questions in `resolveCandidateQuestion`); before that they stay unmapped, as Track 160's span fixtures expect.
Checkboxes ("Current role", "I currently work here"), "Most recent employer" alone, "Previous employer", and longer wordings are never mapped.
The current entry stays out of the application work history (`in_work_history` 0), so Greenhouse-style employment blocks keep filling from past jobs, and the previous-employment rule and `WORK_HISTORY_ENTAILMENTS` are unchanged.
`pnpm profile:entries` (06-job-posting-model/305) sets the entry's role as a new approved revision.

## Relationships with the company and outside activities

`relationships_with_employer` (boolean, global or company, sensitive) answers "Are you involved in any active or potential relationships with <Company>?" and wordings naming the company, "this company", or "us"; a Yes must name the company (company scope), and a company's own answer wins there.
Relatives, government officials, conflicts of interest, referrals, prior employment, relationships with people (employees, recruiters, romantic), and negated wordings keep their own handling (`employerRelationshipQuestion`).
`outside_activities_during_employment` (boolean, global, sensitive) answers only forward-looking wordings ("once employed by <Company>", "during the internship", "expect to", "will you continue"); a present-only "Are you currently engaged in outside business activities?" is never mapped, so it never contradicts current employment (`outsideActivitiesQuestion`).
A saved No answers a text box asking for a list ("Please list …") with "None"; a saved Yes holds such a box for the candidate to describe.
A question asking both holds.

## Summer class standing

The question mapper maps class-standing questions to `term_class_standing` (Sophomore, Junior, or Senior) or `term_class_standing_matches` (Yes or No) only when the posting states one season and year (`statedPostingTerm`: the title first, then the text; `postingTerm` in the question context).
The rule (`packages/domain/src/term-standing.ts`) reads four families: completed ("Will you have completed your junior year by the start of the internship?", and the present-tense "Have you completed your junior year?" per the candidate's answer), entering or rising ("Are you a rising senior?"), "will you be a senior" with a reference to the internship's start or the fall after it, and class standing at the start of the internship or for the fall of that year.
It settles only a summer term and a spring graduation (April to June), one to three years after the summer, in a four-year bachelor's program.
The graduation date is the one the run's resume prints (runGraduation's order): a channel application (Handshake Quick Apply or a transcript form) reads only the channel's saved date; any other the global saved date, else the profile's.
So the default profile's May 2028 graduation makes a summer-2027 applicant a rising senior (completed junior year: Yes; standing: Senior), and the May 2029 profile a rising junior (No; Junior).
Negated, graduate-level, month-dated, other-year, other-season, multi-question, and two-year wordings (Track 166's "completed your junior year … entering your senior year … or a graduate student") are not settled and go to the candidate.
Without a stated summer term nothing maps, so span answering still refuses model-derived time-relative standing (Track 166, 131); with one, span refuses these questions as `mapped question`.
An answer to such a question is used for that run only, never saved.

## Relatives in government

`relative_government_employee` (boolean, global, sensitive) records that an immediate family member is employed by a U.S. government body or public institution as a non-official.
`relative_government_official` now means the narrow sense only: elected, appointed, or senior office holders, politically exposed persons, foreign officials, state-owned company employees, or officials with authority over the employer.
`relativeGovernmentReading` (`packages/domain/src/relative-government.ts`) reads each question: a foreign-only question is narrow; one counting any employee of a government agency, public institution, public school, or the civil service is broad; one naming only elected, appointed, senior, or politically exposed officials or state-owned companies is narrow; a bare undefined "government official" is answered directly and kept per wording.
Broad questions read `relative_government_employee`, and a saved Yes picks the one Yes option naming a current official ("Yes, I am a relative of a current Government Official"); narrow ones read `relative_government_official`, always as narrower (only a saved No answers them).
A broad question only about a spouse, household, children, or siblings is narrower, so a saved Yes about a parent never answers it; a narrow question asking about the candidate and relatives together holds.
The existing guards stay: associates, friends, business partners, or a question naming the employer hold.
fixture: modelled from captured 2026-12-05 text (Coinbase's option text and own-official definition, Tallgrass's "non-US government official" question); the held runs keep no question labels.

## Held runs after a fact is removed, and replacing an answer

A continue plans again a filled decision whose saved fact was revoked or removed since the run paused (`revokedFactDecision`, `packages/agent/src/stale-fact-decisions.ts`), with a timeline line naming the question, never the value; a field the candidate answered through a pause keeps that answer.
A superseded fact that still exists with a new value is not detected; a held run's answered question is replaced with `pnpm run:answer --q <n> --answer "<text>" --replace` (06-job-posting-model/160).

## Not covered

Live ATS pages, and the real profile's own entries and facts (the manager writes them).
