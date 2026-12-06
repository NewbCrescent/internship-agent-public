# A Rippling posting removed from its job board was read as a form and held as having no application content

Found 2026-12-05 (Track 181): Bound <run id> "Engineering Intern (Summer 2027)" (fit 85, suggested rippling with an unconfirmed ATS), whose runs <run id> and <run id> (created 2026-12-05T22:05:56Z after the manager's retry) were both held by Track 80's no-content blocker ("The form the agent filled has no application content (no resume and not your name with your email) …").

Findings: the raw trace of the newest run, `data/profiles/real/trace-artifacts/17a006225ae979dd087bb1f51fbb875f.trace`, shows `Frame.goto` to the posting `ats.rippling.com/bound/jobs/f489575d-…` ending on Bound's job board at `ats.rippling.com/bound/jobs?rr_message=job_not_found`.
Its screencast frames show the board (Search, All departments, All job types, All locations, "5 roles across all departments in all locations") with Rippling's toast "This job post is no longer available", five other roles (Human Resources, IT Operations & Security, Product Management, Quality Assurance, and Revenue Operations Intern, all Summer 2027), no Engineering Intern, and the footer's "United States (English)" display-language list.
The agent read the board's search box, its three filter lists (role=combobox tree lists), and the display-language list as the form; it clicked no Apply entry and made no walker hop.
The decisions of <run id> and <run id> are identical: the search box skipped as a list search box, the three filters skipped as optional, and the display-language list kept at "United States (English)"; every Bound run since <run id> (2026-11-27T04:12Z) has the same decision set.
The 2026-11-21 run <run id> had reached `…/f489575d-…/apply` with the real form, so the posting was removed between 2026-11-21 and 2026-11-27.
No trace survives for <run id> (only the newest run's raw trace is in trace-artifacts, and the job has no run-traces folder), so its identical decisions are the evidence for that run.

Cause: the keep on the board's display-language list made `reachedApplicationForm` true, so the closed-posting checks (which run only on no-form pages) never ran, a run was saved awaiting approval, and Track 80's guard held it; `closedPostingNotice` did not know Rippling's redirect or wording either.

Fix (Track 181): `ripplingClosedPostingNotice` in `packages/browser/src/site-navigation.ts` reads, on `ats.rippling.com` only, the board's address with `rr_message=job_not_found` or the toast "This job post is no longer available"; `closedPostingNotice` uses it, and `startBrowserRun` (`packages/agent/src/browser-orchestrator.ts`) reads it before anything is planned, so the run is a `PostingClosed` (an Error on a candidate-started run), nothing is filled or saved, and the pipeline skips the job as "Posting closed".
No Rippling adapter or classification change was needed: Rippling forms are already read (APEX Analytix run <run id> paused on exactly its three open questions, Track 156).

The real form, for the record: Rippling's form at `<posting>/apply` (<run id>'s evidence text, 2026-11-21) shows Résumé*, First name*, Last name*, Email*, Pronouns, Current company, Phone number*, Location*, LinkedIn Link, Cover letter, Preferred First Name, a referral Yes/No, Date available to start, work authorization, sponsorship, and the voluntary EEO block.

Counts from the real DB (read-only, 2026-12-05): 3 jobs whose latest run has suggested ATS rippling with an unconfirmed ATS (Bound <run id>, Forterra <run id> paused for input, APEX Analytix <run id> paused for input), so 2 besides Bound; 7 jobs have an ats.rippling.com address, the other 4 with no run.
Of 252 open runs, exactly 1 awaiting-approval run carries the no-content blocker: Bound <run id>.
Among paused runs, 9 have no name-with-email or resume decision: 8 confirmed Workday runs the guard does not cover, and MITRE <run id> (unconfirmed Phenom stepped walk), which would carry it once its open questions are answered.

Regressions: `pnpm test:browser-worker:fast` (the Track 181 case in `ats-classification.test.ts`), `pnpm test:browser-worker:local` (the two Track 181 cases in `run-lifecycle.integration.test.ts`, which fail on the old code: a saved awaiting-approval run instead of a rejection, and a started run instead of a "Posting closed" skip), and `pnpm test:browser:site-navigation` scenario (viii) in real Chromium against `testing-harness/browser/fixtures/rippling-job-not-found-board.html`.

fixture: captured 2026-12-05 (the board's address, toast text, control set, and role rows from run <run id>'s raw trace and screencast; the board fixture's markup is reduced, its filter lists to plain inputs, since the trace recorded no DOM snapshot)

Live confirmation pending: the manager's retry of Bound's run; this bug stays in `bugs/open/` until then.
Whether the candidate-approved click of 2026-11-21 (run <run id>) sent an application is still unknown; this fix does not touch submission state.

## Refuted causes

- The agent read the application form but missed fields in an iframe or shadow DOM. Evidence: raw trace 17a006225ae979dd087bb1f51fbb875f: the page was `ats.rippling.com/bound/jobs?rr_message=job_not_found`, and the fields read were the board's search box, filters, and display-language list; Rippling forms are read in the main document (APEX Analytix run <run id>, and Forterra's and APEX's runs saved at `/apply?…&step=application`).
- Rippling's "Apply now" step or a form behind a button was not clicked. Evidence: the same trace and screencast: the posting page never loaded, and the board lists five roles, none of them Engineering Intern, so there is no Apply entry to follow.
- The form was a newsletter or sign-up box. Evidence: run <run id>'s decisions have no email field: search, all departments, all job types, all locations, display language.
- Rippling is an unsupported ATS that needs an adapter or classification. Evidence: APEX Analytix's Rippling run <run id> was read and paused on exactly its three open questions (Track 156 live confirmation, 2026-12-04).
- A sign-in or CAPTCHA wall hid the form. Evidence: the trace has no password field and no challenge; the screencast shows Rippling's public job board.
