Overview reads only the 20 newest posting summaries.
Applications uses validated, clamped `?page=N` parameters with 50 entries per page and stable id tie-breakers.
Application status filters run before pagination; aggregate pipeline and outcome totals remain workspace-wide.
Page links preserve the list's options; changing a control resets to page 1.
Jobs also takes `?country=XX|none&minPay=N`, validated in `packages/domain/src/posting-filters.ts`: a posting matches each country it states, and minimum pay compares USD per hour against the top of the stated range, converting monthly and yearly pay at 2,080 hours a year in one SQL expression (`packages/db/src/posting-filter-sql.ts`) shared by the Jobs summaries and the agent's kept review-queue reads.
Postings without a stated country or comparable USD pay are hidden by those filters and counted in the toolbar; "Not stated" lists the countryless ones.
Country labels are computed on the server.
The Jobs pager keeps the window position and shows a pending state instead of scrolling to the top.
Reads do not recompute fit.
**Refresh all** on Applications resolves every prepared application whose resume changed in its Server Action, retaining the existing approval and submission safeguards.
With `INTERNSHIP_AGENT_MANUAL_ONLY=1`, Applications → Ready to apply is the manual checklist: package approval, browser runs, and submit approvals are hidden and refused at their entry seams (nothing is removed; unset the flag to restore the AI flow), and checking an application off ("Applied ✓" and a confirmation on its detail page) records a terminal candidate-applied `SUBMITTED` with no undo.
