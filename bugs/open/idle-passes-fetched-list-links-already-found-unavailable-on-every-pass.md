# Idle passes fetched list links already found unavailable on every pass

Found 2026-12-11 (read-only study of an idle `pnpm pipeline:watch --once --profile real` pass, about 205 s, of which about 89 s went to the list rescan).
The real pass log (`data/profiles/real/pipeline-logs/2026-12-10.log`, UTC times) shows the SimplifyJobs check from 2026-12-11T07:08:02.819Z to 07:08:48.763Z (46 s): "168 listed links were already in the workspace and not fetched again. Scanned 47 listed internship links ... 43 public postings were unavailable or lacked a usable description ... HTTP 429 20, no schema.org JobPosting data 14, HTTP 403 6, redirected away from the posting's site 2, no public Greenhouse board found for the company 1."
The Vansh check from 07:14:02.809Z to 07:15:31.835Z (89 s): "109 listed links were already in the workspace and not fetched again. Scanned 131 listed internship links ... 19 public postings were unavailable ... no schema.org JobPosting data 15, redirected away from the posting's site 2, HTTP 403 1, HTTP 404 1."
The day's discovery trace (`data/profiles/real/discovery-traces/2026-12-11.jsonl`, Vansh pass at 07:14:04) also shows 9 rows not reached because the 150-request budget ran out.

Causes:
1. `fetchGitHubJobList` (`packages/agent/src/github-job-list-source.ts`) drops links already in the workspace before any request (`knownLinkKeys`), but kept no record of links it had found unavailable, so every pass fetched each of them again (closed postings, pages without schema.org data, 404s, and redirects away from the posting's site).
2. Vansh rows link through `go.vansh.nyc` short links, whose `postingLinkKey` is null, so each of the 109 rows already in the workspace was known only after one paced short-link request (500 ms per host), every pass, which also used up the posting-request budget.

Fix (Track 221):
`src/list-link-health.ts` with table `discovery_link_health` (migration 0041) skips a link found unavailable (a missing DNS name, HTTP 404 or 410, or the code's own closed or unusable reasons) for 24 hours, then fetches it once more, and backs every other failure (429, 5xx, 408, 403, timeouts, temporary DNS failures) off for 30 minutes only.
A link that comes back is un-cached at once, a Vansh short link is remembered with its board link for 24 hours (a known posting behind it costs no request or scan slot), and a list the candidate added in the last 24 hours reads every link on its first fetch.
`INTERNSHIP_AGENT_UNAVAILABLE_LINK_HOURS` and `INTERNSHIP_AGENT_LINK_RETRY_MINUTES` override the times; the trace records skipped rows as `cached-unavailable`, the list notes count them, and the pass's `Timing:` line shows the lists' seconds and the skipped count.
Details: `docs/technical/06-job-posting-model/457-track-221-unavailable-link-cache-and-receipt-scan-skip.md`.

Regressions: the Track 221 cases in `pnpm test:jobs:fast` (`testing-harness/jobs/github-list-source.test.ts`; a dead link fetched again within 24 hours and a transient failure kept for 24 hours fail on the old code) and `pnpm test:jobs:local` (`testing-harness/jobs/discovery.integration.test.ts`; the dead link fetched again through a list source check fails on the old list source), plus `pnpm test:db` (`testing-harness/db/scan-caches.test.ts`) and `pnpm test:agent:pass` for the Timing line.

Harness impact: new scenarios in the existing discovery suites and a new `testing-harness/db/scan-caches.test.ts` under `test:db`; the manifest descriptions of `discovery-contracts`, `bulk-discovery-run`, `sqlite-persistence`, and `pipeline-pass` name them.
Not automatable: the real list hosts' failure mix and the time saved on a real pass (the new `Timing:` line in the real pass log shows it).

fixture: modelled (synthetic list rows and fake fetches; no real list host captured)

## Refuted causes

- The 89 s Vansh rescan is mostly links known unavailable. Evidence: real pass log 2026-12-11T07:14:02Z–07:15:31Z (131 scanned, 109 already known after following their go.vansh.nyc short links, 19 unavailable, 3 unsupported) and discovery-traces/2026-12-11.jsonl (9 rows not reached: request budget).
