A held run whose uploaded resume was replaced on the same channel sends that channel's current upload instead of stopping (Track 170).
`rebindSupersededBaseResume` (`packages/agent/src/base-resume-service.ts`) runs at the start of `continueBrowserRun`, of `submitBrowserRun` for a run awaiting approval, and of `approveRunSubmissionAutomatically`.
It changes only runs paused for input or awaiting approval; a submitted, submitting, failed, or cancelled run is never changed.
Each `base_resume` decision and the run's `base_resume_id` that name a replaced upload move to the current upload of that upload's own channel (`default` to `default`, `handshake_internal` to `handshake_internal`), after the current file's SHA-256 is checked again.
The run's pauses and answers, including answers given for that run only, stay as they were.
The timeline records `Resume swapped for your newer upload: ` with both labels and the first eight characters of both SHA-256 values; original file names never appear there.
A submit approval standing on the run is withdrawn, because it covered the old file; `submitBrowserRun` on such a run stops with "approve it again" before any page opens, and the candidate approves the run again.
Under the auto-submit policy, `approveRunSubmissionAutomatically` swaps the file before it checks `autoSubmitBlockers` again and logs its own approval, never the candidate's; a kept attachment still holds the run.
The stop stays when the current upload is missing or changed on disk (the checksum message), when `INTERNSHIP_AGENT_RESUME_SOURCE=generated` is set, when the run's graduation profile uses the other channel, and when the run is not held.
Workday and several-page runs plan their uploads again on every walk, so they already sent the current upload; the swap gives them the same event and approval withdrawal.
`pnpm pipeline:rebind-resume --profile real|demo` lists held runs that name a replaced upload with ids, labels, short hashes, and counts: the default dry run opens the database read-only and writes nothing, and `--apply` swaps them under the pipeline lock.
Applying it also lets the next pipeline pass continue answered runs whose last continue failed on the replaced upload, because the swap updates the run after that failure.
