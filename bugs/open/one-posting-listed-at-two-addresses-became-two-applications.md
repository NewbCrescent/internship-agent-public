# One posting listed at two addresses became two applications

Found 2026-12-01 in Track 121's triage of the no-form blockers (b6244893e6b, bd5ac093230).
NVIDIA: job <run id> (Eightfold, jobs.nvidia.com/careers/job/893398824101) and job <run id> (nvidia.wd5.myworkdayjobs.com/…_JR2030178) are the same application: Eightfold's public job API gives job 893398824101 the `ats_job_id` JR2030178 (2026-12-01).
<run id> stopped on 2026-11-30 00:36 UTC with "No application form was reached at https://www.nvidia.com/en-us/about-nvidia/careers/" (stop capture 2026-11-30T00-36-01-554Z-job-no-form: NVIDIA's careers home page), while <run id> is applying and paused on a candidate question.
ViaSat: job <run id> (Jibe, careers.viasat.com/jobs/10478?icims=1) and job <run id> (careers-viasat.icims.com/jobs/10478/job) are the same application: the Jibe page's data gives `apply_url` careers-viasat.icims.com/jobs/10478/login.
<run id> stopped on 2026-11-25 18:51 UTC with "No application form was found … It may sit behind an Apply button" (no stop capture; captures began with Track 42), while <run id> holds an iCIMS account stop.
Cause: discovery records a posting once per address, and nothing links an Eightfold job to its Workday requisition or a Jibe job to its iCIMS job, so a second record is prepared and run for the same application.
Mitigation (Track 121): `pnpm pipeline:settle --job <duplicate> --duplicate-of <kept> --reason "<reason>" [--dry-run]` closes the second record (same normalized company and title, different addresses, no submit attempt) with a note and a "Duplicate posting" skip and leaves the kept record unchanged (docs/technical/06-job-posting-model/455-settling-no-form-stops-from-their-captures-and-duplicate-postings.md).
Next step: discovery-time identity (Eightfold's `ats_job_id` against the Workday requisition; Jibe's `apply_url` against the iCIMS job id) so a second record is never prepared, and the Workday handoff looking for another record of the same requisition.
Open questions: why NVIDIA's posting landed on the careers home page on 2026-11-30 00:36 (its run trace was pruned; settled by a kept trace of an Eightfold posting redirecting there, or Eightfold's job state at that time); why ViaSat's 2026-11-25 18:51 run found no Apply entry on the Jibe page (settled by a capture of a Jibe page stop).
Regressions for the mitigation: the `--duplicate-of` cases of testing-harness/agent/stale-stop-settlement.integration.test.ts (`pnpm test:agent:settle`).

fixture: modelled (synthetic duplicate records)

## Refuted causes

- NVIDIA's posting closed on 2026-11-30. Evidence: Eightfold's public job API answered job 893398824101 open on 2026-12-01 (ats_job_id JR2030178, updated 2026-12-01 22:18Z).
