# Paylocity's Did you Graduate? kept the site's default Yes

Found 2026-12-06 in Paylocity run <run id> (Air Combat Effectiveness Consulting Group) while triaging it for Track 187; not fixed there.
Fixed in Track 195 (merge <run id>), confirmed live 2026-12-07.
Run ids are first eight characters; no saved value is recorded here.

The required education question `educationHistory.didYouGraduate.0` ("Did you Graduate?") was decided keep: the site's default "Yes" was left in place, while the candidate's saved graduation date is in the future.
Whether the candidate has graduated is a statement of fact about the candidate, which the agent must not leave at a site default.

Cause (Track 195; runs <run id> and <run id>, their traces, stop captures and screencasts, and Paylocity's public public-apply bundle read 2026-12-06):

1. "Yes" was not the site's default: both runs read the form before uploading the resume (<run id>: reads call@361 and call@790, upload call@888; <run id>: reads call@2099 and call@2422, upload call@2520), and <run id>'s screencast at its second read shows "Did you Graduate?" as "--" with no Degree Obtained or Graduation Date.
2. After the upload Paylocity's resume parse (`ATTACH_RESUME_SUCCESS`) fills the entry: its bundle sets `didYouGraduate` from the parsed resume, true whenever the parsed degree has an id, and draws Degree Obtained and Graduation Date only while it is true, so the stop captures show "Yes", "Other", and an empty Graduation Date.
3. No planner rule answered a "Did you graduate?" list from the saved graduation date: run <run id> kept it only because the collector read the widget's options as its shown value (fixed in Track 187), and run <run id>, reading "--" as no value, paused it.

Fix (Track 195, packages/browser/src/autofill-planner.ts):

- `graduatedEntryDecision` answers an education entry's graduated question ("Did you Graduate?", "Graduated?", "Degree completed?"; a field id naming education, the first entry only, Yes and No its only answers) from the run profile's graduation date against today: a date still ahead picks No, a date passed picks Yes, and the same day is left to the usual rules.
- It runs before any rule that keeps a shown value, so a "Yes" the resume parse set is never kept.
- `highSchoolGraduatedDecision`, in `schoolQuestionDecision`, answers "Did you graduate from high school?" from the saved high school's graduation year against today's year.
- The pick is kept by Track 187's react-widgets kept-check, unchanged.

Regression: scenario (xi) in `testing-harness/browser/site-navigation-run.ts` (`pnpm test:browser:site-navigation`) with and without `?parsed=1`, plus `testing-harness/browser-worker/graduated-question-track195.test.ts`; on the old code the list paused (and, with the parse's "Yes" shown, was kept).

fixture: modelled (the list shaped like run <run id>'s captured Desired Salary Type DropdownList, scrubbed; Degree Obtained and Graduation Date drawn only while Yes, and the parse's Yes, from Paylocity's public bundle read 2026-12-06)

Confirmed live 2026-12-07 (read-only real database, merge <run id>): Air Combat Effectiveness Consulting Group job <run id> was retried after the fix at 04:55:17Z, and its new run <run id> (created 05:05:45Z) chose No on `educationHistory.didYouGraduate.0` from the saved graduation date (basis `graduation_date`, global scope) and paused only on Desired Salary Type (held by rule), where run <run id> had paused on Did you Graduate? and run <run id> had kept "Yes".

## Refuted causes

- "Yes" was the site's default for Did you Graduate?. Evidence: run <run id>'s screencast at its second form read (trace frame at 122,696 ms, before the resume upload call@888) shows "--", and Paylocity's public bundle sets didYouGraduate from the resume parse (forced true when the parsed degree has an id); run <run id> also read the form (call@2099, call@2422) before its upload (call@2520).
