# Workday degree lists offering a coded and a plain spelling of the same degree asked the candidate

Found 2026-12-08 (Track 206) on Tokio Marine's Workday run <run id> (tmnas.wd5, walked 2026-12-01).
Run ids are first eight characters; no saved value is recorded here.

Evidence:
1. The run paused on the education Degree list with "No degree option on this Workday site fits … Options: Select One; DXPF2.Bachelor of Arts; High School Diploma; Elementary school completed; Associate of Science; Associate of Business Admin; Bachelor of Business Admin; Bachelors Degree; Advanced Level; Associate of Applied Science; Associate of Arts; Bachelor of Fine Arts."
2. The question showed only the list's first 12 options.
3. With only those options `chooseDegreeOption` picks "DXPF2.Bachelor of Arts" for the candidate's B.A., so a second Bachelor-of-Arts option past the 12th is inferred; the trace was pruned and nothing captured the rest of the list.

Cause: two options of the same bachelor's kind asked whatever their wording, so a reference-coded "DXPF2.Bachelor of Arts" beside a second spelling of the same degree held the row, and the no-fit question showed only the first 12 options, hiding the tie.

Fix (Track 206): `chooseDegreeOption` (`packages/domain/src/application-history.ts`) sets a leading reference code, a trailing parenthetical naming the same degree, the abbreviation alone, a plural or possessive "Bachelor's", and a trailing "Degree" aside, counts the spellings that remain alike as one answer, and takes the first offered without a code; options that differ in any other word still ask.
`degreeOptionsFirst` puts a degree row's weighed options first in its question (`packages/browser/src/ats/workday-history.ts`), so a row that asks names the tied options even past the first dozen.

Regressions: `pnpm test:domain` (`testing-harness/domain/workday-degree-spellings-track206.test.ts`); `pnpm test:browser:fixture` (the `?lists=coded` and `?lists=coded-tie` loops in `testing-harness/browser/fixture-run.ts`).

fixture: modelled (the stored question's first 11 option texts; the plain "Bachelor of Arts" past them is assumed)

Pending live verification: the manager's retry of <run id> must choose a Bachelor of Arts option, or ask with the tied options named.

## Refuted causes

- The list was read before its options loaded (Track 141's race). Evidence: run <run id>'s stored question lists 12 loaded options.
- Tokio Marine offers no Bachelor of Arts. Evidence: the stored question lists "DXPF2.Bachelor of Arts".
