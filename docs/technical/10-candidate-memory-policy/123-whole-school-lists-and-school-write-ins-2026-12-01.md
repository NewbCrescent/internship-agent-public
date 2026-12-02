**Whole school lists and school write-ins (Track 123, 2026-12-01).**
Recognition reads up to 10,000 options per list (`BROWSER_FIELD_OPTIONS_MAX` in packages/domain `src/browser.ts`), native selects and react-select lists alike, because real school lists run past 3,000 options.
Pause records keep at most 500 of a field's options (`PAUSE_OPTIONS_MAX`, `pauseOptions`), so stored runs and the answer inbox are unchanged.
A school list is matched to the profile school over the whole list by the existing same-words, campus, and state-suffix rules, never by fuzzy guessing among several options.
A list of 500 or more options never takes "Other", because lists read before Track 123 and every stored pause record may be cut short.
A school list followed by an "If you selected other, please specify" box takes its one "Other" option when no option shares a distinctive word with the profile school, and the box then takes the profile school (basis `profile` `school`).
"Please list the school or university you will be enrolled in during the internship or co-op?" takes the profile school, in a text box or a text area, only while the run profile's graduation date is after today and after the saved availability window (its end, else its start).
Questions about other or past schools ("Have you ever attended a non-U.S. university?", "Which other universities have you attended?") stay with the candidate, and high-school questions keep the candidate's 2026-11-26 rule.
The regressions are `pnpm test:browser-worker:fast` (`school-lists-track123.test.ts`) and `pnpm test:browser:greenhouse` (`?schools=1`).
