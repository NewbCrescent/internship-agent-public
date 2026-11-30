# The job-list bounded-reads test timed out at vitest's 5-second default under load

The test "keeps counts global while paging status-filtered applications and review entries" in `testing-harness/jobs/job-list.integration.test.ts` (describe "bounded dashboard reads") failed with "Test timed out in 5000ms" (5096, 5797, and 5924 ms).
It failed `pnpm agent:finish dashboard` in the Track 114 merge round, while `pnpm test:jobs:local` alone passed 2 of 3 runs.
The machine's load average was 3–4 at the time.

## Cause

The test builds a 2000-job workspace in one test and ran under vitest's default 5-second budget.
The code under test is unchanged since <run id>.

## Fix

That one test has a 30-second per-test timeout (Track 114 round 3).

## Refuted causes

- Track 114 or Track 111 changed the dashboard job reads. Evidence: git diff --stat <run id> <run id> -- packages/db packages/jobs testing-harness/jobs package.json is empty.
