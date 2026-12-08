# Any-employer authorization in the posting's country and salary text a numbers-only Workday box dropped were held

Found 2026-12-07 in run <run id> (Workday, ulse.wd5; Underwriters Laboratories "Summer 2027 Data Science Intern - Fire Safety Research", job <run id>; run created 2026-12-08T02:27Z); fixed in part by Track 204.
Run ids are first eight characters; no saved value is recorded here.

## What happened

The run paused on three fields of the application questionnaire.
1. "Are you legally authorized to work for any employer in the country to which you are applying?" (a list: Select One, Yes, No) mapped to AMBIGUOUS: "The unrestricted work authorization wording or country scope requires a direct answer."
2. "What is your desired salary?" (a text box) was typed with the salary rule's answer and paused with "the box did not keep the text (it may take only numbers)".
3. A question asking whether the candidate had ever been employed directly or with an affiliate company of a named third company (a list) was left for the candidate.

## Cause

1. `anyEmployerAuthorizationQuestion` (`packages/domain/src/fact-options.ts`) read as exact only the any-employer wording that names the United States, and only with the place before "for any employer"; every other "authorized to work … for any employer" wording is a near miss, so the mapper held it.
   The posting states one country (job <run id> has one location row, country US), so the posting's country was known; the pre-fix mapper also held "Are you legally authorized to work for any employer in the United States?" because of its word order.
2. The field's markup in the unfillable-field stop evidence is a plain `<input type="text">` with no inputmode, pattern, or maxlength (and not required).
   The run trace shows Workday's `fillField` typed an 18-character three-word text twice, left the box, and read back an empty box both times, then threw `WORKDAY_TEXT_NOT_KEPT_REASON`.
   Job <run id> has no pay row, so `postingPayAnswer` (`packages/domain/src/standard-answers.ts`) gave the salary rule's no-pay text "Open to discussion"; the box dropped an all-letter text, as Copart <run id>'s identical plain text box did in Track 122.
   Whether this box keeps digits cannot be proven without a live load.
   A latent hazard was found beside it: a numbers-only box that keeps digits, "." and "," (the Track 122 fixture's model) would keep "$25–$30/hour" as "2530", and the read-back counted any non-empty box as kept, so a number made out of a range could have been sent.
3. The question names a third company and "affiliate", so the mapper returns UNMAPPED, `WORK_HISTORY_NOT_ENTAILED` (`packages/domain/src/span-answers.ts`) matches, and span answering's tier is A (prior employment: only hand-written entailments, none for third-company employment); the pause record shows span outcome "asked".

## Fix (Track 204)

- Rule A: the exact any-employer wording whose place is the posting's country named without naming it ("the country to which you are applying", "the country where this job is located", "the country of this position", "the country you are applying to", "the country the job is located in", and the like), with the place before or after "for any employer", alone or after a short heading, a Track 203 legal adverb read as the plain wording first, is exact (`anyEmployerAuthorizationQuestion`, `anyEmployerPostingCountryQuestion`).
- The mapper's any-employer block (`packages/agent/src/question-mapper.ts`) scopes it to the posting's one stated country: it maps to `unrestricted_us_work_authorization` (strict resolver, explicit saved basis only) only when the posting's country is the U.S. and no other country is given; with no posting country or several it holds as AMBIGUOUS with a Track 204 reason, and with another country it holds as before.
- The U.S.-named wording with "for any employer" first ("… to work for any employer in the United States?") is exact too, so the posting-country wording behaves exactly like its explicitly named twin.
- Every Track 201 clearance guard and Track 202 heading decision is unchanged; "… without sponsorship", "the country where you live", and "this country" stay near misses.
- Rule B: a Workday text box that keeps only the digits of a text with letters (shown non-empty, no letter, different from what was typed) has changed the answer's meaning, so it is emptied and treated as not kept (`workdayBoxKeptOnlyDigits` in Workday's `fillField`, `packages/browser/src/ats/workday.ts`).
- For a box that did not keep the text, a fill whose basis is the salary fact (`salary_expectation`) is typed once more as digits only when the rule's text names exactly one whole-dollar hourly amount ("$25/hour") and the question asks for an hourly figure (`digitsOnlyPayAnswer`, `retypeDigitsOnly`); the decision record then holds the digits typed.
- A range, an amount with cents (a digits-only box cannot take the decimal point), "Open to discussion", any other text, or a question naming no unit or another unit ("desired salary", "annual salary", "compensation") holds as before; no number is ever taken from a range.
- Rule C: the prior-employment question with a named third company stays the candidate's statement of fact; no code change.

## Decisions on the other two fields

The UL salary field stays held: the posting states no pay, so the rule's answer holds no amount, and "What is your desired salary?" names no unit (the rule's figure is hourly, a salary is usually annual), so a bare number would lose its unit.
The question about prior employment with another company stays a candidate question: no saved fact answers it (the employment keys, such as current_employer, relationships_with_employer, and prior_internships_count, name no third-company employment), and it is never derived from the resume.

## Real-DB search (2026-12-07, read-only, run ids and labels only)

Held runs with the any-employer "country to which you are applying" wording: only <run id>, "Are you legally authorized to work for any employer in the country to which you are applying?".
Other any-employer pauses, none held on such wording: <run id> "Are you legally authorized to work in the United States without restrictions for any employer (such as U.S. citizen, lawful permanent resident, asylee, or refugee?)?" (answered); cancelled <run id> "Do you have authorization to work for any employer in the US?"; cancelled <run id> "Are you legally eligible to work in Canada for any employer?".
Posting-country permit wordings (not any-employer, unchanged): <run id> "Do you possess a valid work permit in the country for which the position resides?" and "Do you possess a valid residency permit in the country for which the position resides?".
Salary pauses with "the box did not keep the text (it may take only numbers)", all held, all on postings with no pay row (the rule's answer was "Open to discussion"), none asking for an hourly figure, so this fix releases none: <run id> "What is your desired salary?"; <run id> "What is your desired base salary?" and "What is your desired total compensation (base + bonus)?"; <run id> "What is your desired annual salary?"; <run id> "What is your desired compensation?"; <run id> "What are your annual salary expectations?".

## Regression

- `testing-harness/domain/signed-statements-and-any-employer-track199.test.ts` and `testing-harness/domain/standard-answers.test.ts` (`pnpm test:domain`): the posting-country wordings, the reversed U.S. wording, the near misses, and `digitsOnlyPayAnswer`.
- `testing-harness/agent/held-question-corpus-track199.test.ts` (`pnpm test:agent`): the mapper's scoping and holds, the Track 201 and 202 cases, and the prior-employment question naming another company staying UNMAPPED at tier A.
- `testing-harness/agent/saved-fact-holds-track124.integration.test.ts` (`pnpm test:memory`): the stop re-check answers the question on a U.S. posting from a user-saved basis, writing only with apply, and holds it with no posting country, two countries, or ordinary authorization alone.
- `testing-harness/browser-worker/workday.test.ts` (`pnpm test:browser-worker:fast`): `workdayBoxKeptOnlyDigits` and `retypeDigitsOnly`.
- `testing-harness/browser/workday-later-pages-run.ts` scenarios (q)–(s) (`pnpm test:browser:workday-later-pages`): an hourly question takes "25" for "$25/hour", a range is emptied and held (never "2530"), and a question naming no unit is emptied and held.

## Not fixed here

- The posting-country permit wordings (open bug `permit-qualified-work-authorization-held-as-an-unused-fact.md`).
- Any-employer wordings with "this country" (no posting-country phrase the rule can read as the posting's country).
- The other five salary pauses: their postings state no pay, so the candidate answers them.
- Amounts with cents in a digits-only box.

fixture: modelled
The wordings are copied from the 2026-12-07 pause records and the field markup from <run id>'s stop evidence, but the numbers-only behaviour of the box is modelled, so live confirmation is pending.
Live check: pending (the manager's questions:recheck after merge).

## Refuted causes
- The UL salary box declares a numeric type, input mode, pattern, or length that rejects text. Evidence: run <run id>'s unfillable-field stop evidence: `<input type="text">` with no inputmode, pattern, or maxlength.
- The agent typed a salary figure the box rejected. Evidence: run <run id>'s trace (…-2.zip): both fills typed the rule's three-word no-pay text (an 18-character shape with no digit), and job <run id> has no job_compensation row.
- The any-employer hold came from the posting stating no country or several. Evidence: job <run id> has one job_locations row with country_code US; the pre-fix mapper also held "Are you legally authorized to work for any employer in the United States?", so the hold is the near-miss branch of anyEmployerAuthorizationQuestion.
- A saved fact answers the prior-employment question naming another company. Evidence: the active fact keys (current_employer, relationships_with_employer, prior_internships_count and the other employment keys) name no third-company employment; the mapper returns UNMAPPED, span answering's tier is A, and "affiliate" is in WORK_HISTORY_NOT_ENTAILED.
