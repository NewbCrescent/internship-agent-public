# Authorization and sponsorship wordings without authorized, eligible, or sponsor were left for the candidate

NVIDIA (Workday runs <run id> and <run id>) asked "Will you require employer support to obtain or maintain authorization to work in that country? e.g. (work permit)" with Select One/Yes/No.
Member Solutions (Workday run <run id>) asked "Are you legally entitled to work in the country the job is located in ?" with Yes/No.
Invitation Homes (Workday run <run id>) asked "Do you have current authorization to work in the United States?" with Yes/No.
Each posting is in the United States, and the candidate's saved work-authorization and sponsorship answers for the United States are current, yet every run waited for the candidate.

Cause: the deterministic mapper returned UNMAPPED for all three wordings.
Sponsorship was read only from "sponsor…", "visa support", "petition", or "immigration sponsorship"; work authorization only from "authorized to work", "work authorization", or "eligible to work"/"legally able to work".
"Employer support … authorization to work", "entitled to work", and "authorization to work" were not read, so no saved fact (and no Track 140 sponsorship rule) was consulted.

Fix (Track 141, `packages/agent/src/question-mapper.ts`): `ELIGIBLE_TO_WORK` also reads "(legally) entitled to work"; a new `AUTHORIZATION_TO_WORK` reads "authorization to work" behind the same `NOT_WORK_AUTHORIZATION` veto as eligibility; `SPONSORSHIP` also reads "require/need … employer/company/employment support/assistance/help … work authorization/permit/visa".
Regressions: `testing-harness/agent/saved-fact-reuse-track141.integration.test.ts` (mapper cases and the stop re-check answering all three from saved facts).

fixture: captured 2026-12-03 (stored pause labels and options read read-only)

## Refuted causes

- The saved answers were missing. Evidence: the read-only candidate_facts listing of 2026-12-03 shows current user-sourced authorized_to_work country:US and requires_sponsorship country:US.
- Track 140's sponsorship-denial rule missed NVIDIA's option set. Evidence: the options are plain Select One/Yes/No, and a read-only replay of the mapper on 2026-12-03 returned UNMAPPED, so no fact rule ran.
