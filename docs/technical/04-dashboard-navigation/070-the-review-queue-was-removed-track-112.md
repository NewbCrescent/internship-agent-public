**The Review Queue was removed (Track 112).**
The candidate asked on 2026-11-30: "why are there some in the review queu that say "ready for review"? they should be auto submitted, also why is there a review queue in the first place? I think it should not exist anymore since we want speed".
`/review` now only redirects to `/answers`, and the sidebar has no Review Queue item.
Prepared packages are listed under Applications, filter "Ready to apply" (`/applications?status=READY_FOR_REVIEW`); each row opens its detail page.
Approve package and Withdraw stay on the application detail page.
Held runs wait under Applications → Applying, and their questions in the Answer inbox and the detail page's browser-run panel.
In manual checklist mode (`INTERNSHIP_AGENT_MANUAL_ONLY=1`) the check-off ("Applied ✓") is on the application detail page, shown for a READY_FOR_REVIEW or NEEDS_INPUT application without a live run; the list is Applications → Ready to apply.
The two-click "Not for me" skip is on the application detail page.
Skipped postings and Restore are a "Skipped postings" panel on Applications (`components/applications/SkippedPostings.tsx`), at most the 50 newest skips.
Refresh all is a "Resume changes" panel on Applications (`components/applications/ResumeRefreshAll.tsx`); per-application refresh stays on the detail page.
The application link and the resume PDF are on the detail page's Sources and Resume variants, and the AI fit button is on Jobs.
The focus view settings, the batch skip form, and the sort, age, country, and pay controls were removed with no replacement; the agent, domain, and db code behind them stays, with its tests, unused by any page.
CAPTCHA "finish by hand" items and possible submissions were never on the Review Queue; they stay in the Discord notices and digest, the hold board (`pnpm pipeline:scoreboard`), the Answer inbox's "Needs the browser" count, and each detail page's timeline.
Job statuses read "ready to apply" for READY_FOR_REVIEW on every dashboard page (`apps/dashboard/lib/status-label.ts`); the database status is unchanged.
Overview shows "Ready to apply" and "Needs your input" counts and links to the Answer inbox.
