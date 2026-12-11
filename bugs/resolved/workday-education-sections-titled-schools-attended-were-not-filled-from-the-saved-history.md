# Workday Education sections titled "Schools Attended" were not filled from the saved history

Found 2026-12-06 (board blocker b38968bb2b2 "field of study", "saved answer not used"; one NCR Voyix application, Workday run <run id> on ncr.wd1).
Run ids are first eight characters; no saved value is recorded here.

Cause (run <run id>'s decisions and trace screencast; the traces hold no DOM snapshots):
1. The run has no `history:` decision: School or University (text), Degree (list), and Field of Study (prompt) on My Experience were planned by the generic step planner.
2. The screencast shows the section titled "Schools Attended" with a row "Schools Attended 1" (School or University*, Degree* "Select One", Field of Study, Overall Result (GPA), From / To (Actual or Expected)).
3. `tagSections` (`packages/browser/src/ats/workday-history.ts`) found the education section only by a group labelled "Education", the `educationSection` marker, or a heading reading "Education", so the section was not found and the history walker did not fill it.
4. The generic reader opens no Workday prompt but how-heard, so Field of Study was read with no options and the planner paused "Your profile says … which is not one of its options" with no options recorded.

Fix (Track 184): `tagSections` also takes a section titled "Schools Attended" (or "School Attended") as the education section, by its group label or its heading.
The history walker then fills the row with its existing strict matchers (the school prompt, `chooseDegreeOption`, `matchFieldOfStudyOption`).
"Schools Attended" asks neither for every school nor for high school, so the section gets the college rows only (the candidate's high-school rule is unchanged).

Regression: the "workday schools attended" loop in `testing-harness/browser/fixture-run.ts` (`pnpm test:browser:fixture`) against `testing-harness/browser/fixtures/workday-application.html?education=schools` (a plain heading) and `?sections=aria&education=schools` (an aria-labelled group): Review is reached with one college row whose school, degree, and field of study are filled, no high-school row, and no school, degree, or field of study pause.

fixture: modelled (from run <run id>'s trace screencast; no DOM captured; the rows being role="group" panels as on other tenants is assumed)

Resolved once a live NCR Voyix run fills the Schools Attended row.

Resolved (2026-12-08, Track 206): live NCR Voyix run <run id> (ncr.wd1, submitted 2026-12-06) filled the Schools Attended college row's school, degree, field of study, GPA, and dates from the saved history (its history:education decisions).

## Refuted causes
- Field of Study offered no option matching the saved field of study ("Computer Science" against a longer name). Evidence: run <run id>'s pause recorded no options; the generic step reading never opens a Workday prompt other than how-heard, and the run has no history:education decision, so no search or match ran.
- No field of study was saved. Evidence: key-presence read of the real profile 2026-12-06: question memory "field of study" created 01:11Z before the run, and the planner's own pause quotes the profile field of study.
