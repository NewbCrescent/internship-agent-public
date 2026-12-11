A form with an upload slot is never submitted automatically without the candidate's resume on it (Track 209).
`autoSubmitBlockers` (`packages/domain/src/submission-mode.ts`) adds `RESUME_MISSING_BLOCKER` ("No resume on the form: …") when the run read an upload slot (`readUploadSlot`: an upload decision, a decision on a file field, an optional upload left empty, Oracle's attached-resume block, or an upload pause) and `resumeOnForm` finds no resume of the candidate's on it.
The resume is on the form when a decision uploads a resume variant or the base resume, when Oracle's attached copy of the current upload is kept, or when Handshake's attached resume is kept.
The blocker holds only the auto-submit policy; the candidate's own approval is unchanged, since the candidate sees the form.
The scoreboard files the blocker as `needs-fix` (`submitHoldCategory`), so the auto-fix loop picks it up.
On Oracle Candidate Experience a returning candidate's form shows the resume uploaded earlier as a file name with a "Remove Resume" button and no resume input; `oracleAttachedResumeFromText` (`packages/browser/src/ats/oracle-apply.ts`) reads that file name from the page text.
`packages/agent/src/oracle-attached-resume.ts` reads it on every load of a one-page Oracle run (start, continue, and submit) and records it on the non-page field `oracle-attached-resume`.
When the attached file name is the file name the agent uploads the current resume under, the run keeps it as the resume (`ORACLE_CURRENT_RESUME_KEPT_REASON`), and that keep is not an attachment to confirm.
Another file name, or one that cannot be read, is kept with `ORACLE_OTHER_RESUME_KEPT_REASON` and an open upload pause asking the candidate to remove it on the site (Remove Resume) and start the run again.
When a run uploaded its resume and a later load shows that same file attached in place of the resume input, the upload decision becomes the attached copy, so the submit does not hold the run as a changed form.
At submit, a run whose resume is no longer on the Oracle form (no attached copy and no resume input) or whose attached file is not the current upload is held before the click, with the approval withdrawn and nothing clicked.
Oracle's attachments block was read from captured body text only (stop evidence of 2026-11-29, 12-03, and 12-07); its DOM was never captured, so a tenant that words the button differently gets no keep and the blocker holds the run.
Name equality is the only check that the attached copy is the current upload; two uploads with the same file name cannot be told apart.
Workday's My Experience steps with two generic file drops of unknown section (Samsung, Jabil) are not fixed here: such a run is now held by the blocker instead of being submitted without a resume.
