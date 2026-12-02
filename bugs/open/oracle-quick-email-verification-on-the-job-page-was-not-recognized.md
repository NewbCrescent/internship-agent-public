# Oracle quick email verification on the job page was not recognized

Worthington Enterprises' AI Intern run on 2026-11-27 (pass 28) stopped with "its email step did not show the
expected email box and Next button, so nothing was typed." Its run trace
(trace-job-2026-11-27T01-26-48-590Z, screencast and action log, no DOM
snapshots) shows that after the Apply click the tenant asks for the email on
the job page itself: the body carries
`data-route="job-details.quick-email-verification"` and reads
"Authentication screen. Let's get started / What's your email? / … / I agree
with the terms and conditions", with a round icon-only ">" Next button and a
cookie notice (ACCEPT only) partly over it. No URL change was recorded.
`oracleApplyScreenOf` read the email screen only at `/apply/email`, so the
page was "other" and `submitEmail` returned "unexpected" before typing.

Fix (Track 63, `packages/browser/src/ats/oracle-apply.ts`): a body route
ending `email-verification` (or `quick-email-verification`) with one email
box is the email step; when the box's form has no visible submit button,
the one visible Next or Continue button (aria-label, title, or text) of the
page's main region outside a cookie notice is its Next; a Next that is
disabled until the email and terms are given is accepted, and after typing
and the terms decision the step waits up to 3 s for it to become clickable
("the email step's Next button did not become clickable" otherwise). Nothing
is typed before the terms decision, Next is clicked once, Resend never. An
email-step stop before any code now saves a `step-transition` capture, so a
next miss shows the markup.

Regressions: `pnpm test:browser:oracle-apply` scenarios (10)–(12) (the
route, a Next in the form, a disabled round Next outside it, declined terms,
and a start run from the quick job page); each fails on the old code.

fixture: modelled (the route name and page text captured from run trace 2026-11-27T01-26-48; the URL, the Next markup and its enabled state were not)

Open until a live run passes it. The cookie notice offers only ACCEPT, which
the agent never clicks; if it covers the Next button, the run still stops.

## Track 120 (2026-12-01)

The Worthington hold (job <run id>, stop 2026-11-27 01:26 UTC) predates Track 63's merge (<run id>, 2026-11-27 04:06 UTC) and was never retried; its run trace has since been pruned.
A read-only load of the posting's email step on 2026-12-01 (headless, nothing typed, nothing clicked) shows `…/job/43476/apply/email` redirecting to `…/job/43476/easy-apply/email`, body route `job-details.quick-email-verification`.
The agent's own recognizers on that page read the email step as Track 63 intended: fields "What's your email?" (`#primary-email-1`) and "I agree with the terms and conditions", `siteWallReason` names the Oracle wall, `oracle.screen()` is "email", the inspection finds one email box and an enabled Next before typing, and the tagged Next is the email form's own footer submit (`footer.quick-apply-flow-pagination__buttons > button[type=submit][aria-label=Next]`, icon only).
Two failures remained on today's code.
At the agent's default viewport (1280x720, Playwright's default for the persistent context) the accept-only cookie notice covers Next's centre: Next's box is 891,447 89x52, `elementFromPoint` at its centre is the notice's decorative `.cookie-consent__pulse` frame, and only Next's top ≈18 px are clear, so Playwright's click would be intercepted and time out ("the email step's Next button could not be clicked").
After Next, Oracle's Easy Apply flow follows (`/job/<id>/easy-apply`, block pages `/easy-apply/section/N/block/M`, routes and templates from Oracle's public CE bundle 2607.26), which `oracleApplyScreenOf` read as "other", so the run would stop as an unrecognized step.
Fix (Track 120, `packages/browser/src/ats/oracle-apply.ts`, `packages/agent/src/oracle-email-step.ts`): Next (and the PIN's Verify) is clicked once at a point of it the page shows on top (`visiblePointIn`: the centre, then a 9 x 5 grid inset 3 px), never the notice and never another element; `/easy-apply/email` is the email step by its path too; the Easy Apply flow is its own "easy-apply" screen, after which the run stops with a fixed reason and a `step-transition` capture (and before anything is typed when a run opens there); `/easy-apply/submission-exists` and `.quick-apply-flow-already-applied` are already-applied.
The flow itself is not filled yet: `bugs/open/oracles-easy-apply-flow-is-not-filled.md`.
Regressions: `pnpm test:browser:oracle-apply` scenarios (24)–(28) (oracle-ce-easy-apply.html), the Easy Apply case in `pnpm test:browser-worker:oracle`, the Easy Apply screen cases in `pnpm test:browser-worker:fast`, and the Easy Apply stops in `pnpm test:agent:evidence`; each fails on the old code.
fixture: captured 2026-12-01 (the email step's markup and geometry; the PIN, Easy Apply, and already-applied pages derived from the public CE bundle 2607.26)
Still open until a live run passes the email step.

## Refuted causes

- A CAPTCHA on the email step. Evidence: the trace's findVisibleChallengeIn result was null.
- The terms box was declined. Evidence: the stop text is submitEmail's "unexpected" result, returned before the terms are read.
- The quick email step's Next sits outside the email form and stays disabled until the email and terms are given (Track 63's model). Evidence: read-only load of 2026-12-01: `footer.quick-apply-flow-pagination__buttons > button[type=submit][aria-label=Next]` inside the email form, enabled before typing.
- The quick email step keeps the job page's URL (Track 63's fixture). Evidence: same load: `/job/43476/easy-apply/email`, as in the bundle's route table.
