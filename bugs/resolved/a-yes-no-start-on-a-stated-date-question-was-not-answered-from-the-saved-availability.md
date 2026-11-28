# A Yes/No start-on-a-stated-date question was not answered from the saved availability

Semgrep's Ashby question "Are you available to start on either Tuesday, May 25th, 2026 or Tuesday, June 8th, 2027?" (run <run id>, radio Yes/No) was held as "saved fact not used: available_start_date" (board blocker bb1e46ace6d).
June 8, 2027 lies inside the saved availability window (2027-05-15 to 2027-08-15, both user-saved), so Yes is true.
Cause: no rule read a stated start date against the saved window, and the saved start date 2027-05-15 is not one of the offered options.
Fixed in Track 98: `internshipTermAnswer` (`packages/domain/src/term-availability.ts`) chooses Yes on a Yes/No "Are you available to start on <date> (or <date>)?" when at least one stated date, with its year, lies inside the window; "and", any other word, a date without a year, or no in-window date leaves it paused, and a No is never chosen.
Regression: `testing-harness/domain/start-on-date-track98.test.ts` in `pnpm test:domain`.

The other held wordings on the willing_to_relocate (b5700bfea08), available_start_date (bb1e46ace6d) and work_arrangement (baf697a59aa) blockers stay with the candidate:

- ID.me <run id>: whether the candidate lives within commuting distance of Mountain View, CA for five days a week on site, or would relocate; both Yes options state a commuting distance no saved answer states.
- Raft <run id> and <run id>: relocation to listed places after the internship ends; a later or permanent move is not the saved internship relocation answer.
- Reliable Robotics <run id>: permanent relocation for a full-time role after the degree; same reason.
- Reliable Robotics <run id> and <run id>: a 12-consecutive-week internship starting between May and July; a July start ends after the saved end date, so the window does not settle it.
- Shield AI <run id>, Notion <run id>, Sigma Computing <run id>, Commonwealth Fusion Systems <run id>, Neuralink <run id> and <run id>: which-office lists where several options are true; picking one, or "No preference", is a preference the candidate never stated.
- Mom's Meals <run id> and <run id>: an open explanation of housing plans.
- Cloudflare <run id> and <run id>: when the candidate could start a full-time role after an offer; no saved answer settles it (<run id> is the London posting).
- Strava <run id>: a preferred start date between two in-window dates; a preference, and both options are true.
- Waymo <run id>: a "Start date" number box that is a history row's start month on an unrecognized site, not the availability date.
- Axon <run id>: "Are you able to work full-time on-site (London)?" on a London posting; once its board is re-read the US-only rule rules it out.

fixture: captured 2026-11-28 (the held wording and options from the real run's pause record; the tests use fictional dates)
