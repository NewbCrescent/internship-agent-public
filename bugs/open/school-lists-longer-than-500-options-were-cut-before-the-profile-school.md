# School lists longer than 500 options were cut before the profile school

School questions waited for the candidate although the profile holds the university (Track 123, 2026-12-01).
Held runs: two on Palantir's Lever form (<run id>, <run id>), Nintendo's Greenhouse "School Name" (<run id>), SharkNinja's Greenhouse "Which college did you attend?" (<run id>), and two on Jump's Greenhouse form (<run id>, <run id>).
Their stored pauses hold exactly 500 options, alphabetically from A to somewhere in C to G.
The public lists are much longer: 3,302 options on the Lever native select, 3,379 on Nintendo's list, and 1,790 on SharkNinja's, whose "Other" option was also past the cut.
Cause: recognition kept at most 500 options per field (`MAX_OPTIONS` in `packages/browser/src/form-recognition.ts`), the react-select reader kept at most 500 (`readComboboxOptions` in `packages/browser/src/handshake-executor.ts`), and `browserFieldSchema` allowed at most 500, so the profile school, listed late in the alphabet, never reached the planner's matchers.
Two smaller gaps were found with it.
CFS's Lever text area "Please list the school or university you will be enrolled in during the internship or co-op?" (<run id>) matched no school wording, and the school rule filled only single-line text boxes.
No rule wrote the profile school into an "If you selected other, please specify" box after a school list answered "Other".

Fixed in Track 123:
- Recognition and the react-select reader keep up to 10,000 options per list (`BROWSER_FIELD_OPTIONS_MAX` in `packages/domain/src/browser.ts`), and pause records keep at most 500 (`PAUSE_OPTIONS_MAX`, `pauseOptions`), so stored runs and the answer inbox are unchanged.
- The existing same-words, campus, and state-suffix matchers now see the whole list; a list of 500 or more options still never takes "Other", because older reads and stored pauses may be cut short.
- `SCHOOL_DURING_INTERNSHIP_LABEL` (`packages/browser/src/autofill-planner.ts`) reads the during-internship wording, typed into a text box or text area, only while the run profile's graduation date is after today and after the saved availability window.
- A school list followed by an "If you selected other, please specify" box takes its one "Other" option when the list is shorter than 500 options and no option shares a distinctive word with the profile school, and the box then takes the profile school (basis `profile` `school`).
- Questions about other or past schools ("Have you ever attended a non-U.S. university?", "Which other universities have you attended?") and high-school questions keep their existing rules.

Regressions: `testing-harness/browser-worker/school-lists-track123.test.ts` in `pnpm test:browser-worker:fast` (fails on the old code: the 3,002-option native list, the long react-select and state-suffixed lists, the 500-option pause record, the during-internship wording, and Other plus a write-in), the 10,100-option trim in `recognition-planner.test.ts`, and `pnpm test:browser:greenhouse` with `?schools=1` (a 3,001-option react-select and a 3,002-option native list pick the profile school past the first 500 options in Chromium).

Read-only dry run `pnpm questions:recheck --profile real` (2026-12-01): before the fix, 885 open pauses, 0 answered by saved answers, 61 skipped, 824 still open (771 would reach AI review).
After the fix, 1 is answered (`profile_field`: the during-internship question on Commonwealth Fusion Systems run <run id>) and 823 stay open (770 would reach AI review); the long-list pauses stay open as expected, since their stored records hold only 500 options and the lists must be read again by a fresh run.

fixture: modelled (fictional lists shaped after the captured sizes and spellings; that real Greenhouse react-select lists draw every option when opened is assumed, not captured)

This stays in bugs/open until a live run picks the profile school on a list longer than 500 options.

Open: Waymo's "Start typing your school's name…" (<run id>) is stored as a list with no options; the answer inbox still shows at most 500 options of an unmatched long list.

## Refuted causes

- The school text-box wordings and the GPA question are still unmatched. Evidence: read-only DB 2026-12-01: their pause records on runs <run id>, <run id>, <run id>, <run id>, <run id>, <run id> and <run id> are already answered (Track 89 stop re-check).
- The option matchers miss the long lists' spellings. Evidence: the public lists (2026-12-01) spell the profile school's option with a hyphen, with a double hyphen plus a state code, and with ' - ', which sameNameKey and stateSuffixedOption already match; the stored pauses hold only the first 500 options, A to C–G.
