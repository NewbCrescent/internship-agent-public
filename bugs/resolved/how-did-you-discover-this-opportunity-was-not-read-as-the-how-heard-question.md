# "How did you discover this opportunity?" was not read as the how-heard question

Found 2026-12-07 (Track 197) on Lazard's Oracle Cloud HCM Candidate Experience form (job <run id>, "2027 AI Engineer Summer Internship").
Run ids are the runs' first eight characters; no saved value or answer is recorded here.

The form asks "How did you discover this opportunity?" as a required Oracle pill question (`oracle-choice-300000003447179-22`) with eight options ("Contacted by <Company> Recruiter", "<Company> Careers Site", "LinkedIn Job Board", "Employee Referral", "Career/University Services", "Recruiting Event", "Agency", "Other"), and draws a required "Please specify the details" text area (`300000003447199-23`) right after it.
- Run <run id> (2026-12-03) did not recognize the question and paused on it; the candidate answered Other for that run only (the decision has no fact basis), Oracle then drew the text area, and the run was held as form changed (its decisions have no `300000003447199` field, so the box exists only for Other).
- Oracle kept that draft, so run <run id> (2026-12-07) saw Other already chosen, kept it as the site's value, and paused needs-input on the details box.

Cause: `isHearAboutQuestion` (`packages/browser/src/ats/hear-about.ts`) did not read "discover", so neither the question mapper (`how_heard`) nor the planner's how-heard branch applied the candidate's how-heard rule, and the details box became a candidate question.

Fix (Track 197, awaiting live confirmation):
- "How did you discover this opportunity?" (and "… discover us", "… the position", and similar) is the how-heard question, so the candidate's rule picks the job-board option ("LinkedIn Job Board" on this form) over the Other the saved draft shows.
- A bare "Please specify" or "Please specify the details" box right after a single-choice list with an Other option is skipped when the plan chose a listed option other than Other (Oracle shows the box only for Other); after Other, or with no plan for the list, it still waits for the candidate's own text, never invented.
- `fieldIdRemap` (`packages/browser/src/field-identity.ts`) leaves a skipped field the later load no longer shows out of its one-to-one matching, so Oracle removing the box (and shifting later render counters by one) neither blocks the re-key nor holds the run as form changed at the submit load.

Regressions: the "(Track 197)" how-heard and field-identity cases in `testing-harness/browser-worker/recognition-planner.test.ts` (`pnpm test:browser-worker:fast`) and the Track 197 how-heard case in `testing-harness/agent/question-mapper.test.ts` (`pnpm test:agent`).

Confirmed live 2026-12-07 (merge <run id>; real DB, read-only): run <run id> (job <run id>, created 15:04:29Z) chose `oracle-choice-300000003447179-22` with the how_heard fact basis, skipped `300000003447199-23` as a box shown only for Other, recorded no pause, was not held as form changed, and was approved by the auto-submit policy at 15:04:30Z.

fixture: modelled (labels and option shapes from run <run id>'s stop capture and run <run id>'s pause record, company names replaced; Oracle hiding the box when the list is not Other is inferred from run <run id>, where it appeared only after Other)

## Refuted causes

- The box is a conditional follow-up of a question the agent answered No or not applicable. Evidence: in run <run id>'s stop capture the box sits directly under "How did you discover this opportunity?", whose site value was Other; run <run id> had no such box until Other was chosen.
- The candidate saved Other as a reusable how-heard answer. Evidence: run <run id>'s Other decision has no fact basis; the current saved how_heard fact (2026-12-05) is not Other.
