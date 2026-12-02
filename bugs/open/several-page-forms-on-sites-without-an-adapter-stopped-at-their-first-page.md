# Several-page forms on sites without an adapter stopped at their first page

The blocker board (`pnpm pipeline:scoreboard --profile real`, 2026-11-27) held four applications only with the several-page stop ("The application at <site> continues over several pages (its button says "<text>"), and the agent fills several-page forms only on sites it has an adapter for.").
Two are Paylocity applications (`recruiting.paylocity.com`, "Next Step", "Step 1 of 5"; see paylocity-applications-span-five-steps.md), one is MITRE's Phenom career site (`careers.mitre.org`, "Next", `step=1&stepname=personalInformation` in the apply page's address), and one is a second Phenom career site ("Next"; its apply page's address was not captured).
No run trace was kept for these runs, and no step after step 1 was ever captured for either site, so no site-specific adapter could be built from evidence.
Track 74 added a generic, conservative stepped walk (`packages/browser/src/stepped-form.ts`, `packages/agent/src/stepped-form-run.ts`): a page that shows its step count is walked step by step with the existing planner, clicking only each step's own Next, pausing on unknowns and on fields the site marks invalid, stopping with a capture on anything it cannot tell is safe, and waiting at the last step for the candidate's approval.
Since Track 80 (2026-11-28) the auto-submit policy submits clean stepped runs too, holding the outcome as a possible submission until a receipt check, and `ATS_KINDS_NEEDING_APPROVAL` is unchanged.
This stays open until a live retry moves these applications past their first page; each stop on a later step saves a capture for a site adapter.
If the second Phenom site's apply page carries no `step=` in its address, the walk does not engage there and today's stop stays.
Track 130 (2026-12-02): the board still held three applications only by this stop: Aptima (<run id>, Paylocity, stopped 2026-11-25T00:02:59Z), Cisco (<run id>, Phenom, 2026-11-25T15:47:24Z), and MITRE (<run id>, Phenom, 2026-11-27T04:12:49Z).
All three stops predate the stepped walk (<run id>, 2026-11-27T23:42Z), and no run has opened these jobs since, so the walk was never tried on them.
Cisco's posting has closed (HTTP 410, Phenom page data with no job, the expired view's "We are not accepting new applications for this role"); Phenom's expired views now read as closed (phenom-expired-job-pages-were-not-read-as-closed-postings.md).
MITRE's stop could not be requeued because of its earlier, reopened possible submission (a-stop-after-a-reopened-possible-submission-could-never-be-requeued.md).
The three stops are released with pnpm pipeline:retry --job <ref> --verified-hold; this bug stays open until a live run walks a Paylocity or Phenom form past its first step.
fixture: modelled

## Refuted causes
- MITRE's several-page form is Workday's own application flow. Evidence: Track 38, run <run id> submit evidence (careers.mitre.org Phenom apply page, step list ending in Review), bugs/resolved/mitres-phenom-form-was-taken-for-workday-and-approved-for-automatic-submission.md.
- The three applications held on 2026-12-02 are held because the current stepped walk refuses their pages. Evidence: their stop events (2026-11-25T00:02:59Z, 2026-11-25T15:47:24Z, 2026-11-27T04:12:49Z) predate Track 74's merge (<run id>, 2026-11-27T23:42Z), and the real workspace has no browser run or event on these jobs since and no run with step- field ids.
- Cisco's careers site needs a new adapter. Evidence: on 2026-12-02 its posting answered HTTP 410 with Phenom page data holding no job (jobDetail hits 0) and the expired view's notice.
