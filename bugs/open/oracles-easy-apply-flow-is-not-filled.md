# Oracle's Easy Apply flow is not filled

Tenants with Oracle's Easy Apply ("quick apply"; first seen: Worthington Enterprises, job <run id>, read-only load 2026-12-01) lead from the quick email step (`/job/<id>/easy-apply/email`) to `/job/<id>/easy-apply`, a block-by-block flow (`quick-apply-flow`: `form.quick-apply-flow__content`, `quick-apply-flow-section` blocks, `quick-apply-flow-pagination`, a summary and fixer view at `/easy-apply/section/N/block/M`), possibly after a code step (`/easy-apply/pin`).
Routes and templates are from Oracle's public CE bundle 2607.26; the flow's real markup cannot be seen without typing an email.
Track 120 recognizes the flow (`oracleApplyScreenOf` "easy-apply") and stops with a fixed reason and a `step-transition` capture after the email (and any code) step, or before anything is typed when a run opens there.

Live capture 2026-12-02: job <run id>'s stop capture `2026-12-02T03-13-13-453Z-job-step-transition` holds only the undrawn shell (`<main id="main">` with `form.quick-apply-flow__content` around an empty `div.apply-flow-page`, then empty `quick-apply-flow-submission-checklist`, `awli-confirm`, and `captcha.apply-flow-summary-captcha`), its visible text is only "Skip to main content.", its screenshot is a full-page spinner, and its run trace holds only screencast frames and actions (no DOM snapshots, no network), the last frame the same spinner.
The agent stopped about 10 ms after the address changed to `/easy-apply`, before Oracle drew anything.
Still missing: the drawn Easy Apply screen of any kind — the profile-import screen, the block and fixer markup (`quick-apply-flow-section` / `apply-flow-block` contents, field rows, ids), the pagination buttons' rendered state and labels, the summary view, the full-page terms agreement, the submission checklist, the summary CAPTCHA's rendering, the submit and confirmation screens, and the English strings of all of them.

Track 142: the agent now waits, without clicking, until the flow is drawn (`oracle.easyApplyReady`, up to 30 s), then clicks Oracle's own link from the flow to its standard application once (`a.quick-apply-flow__manually--link` in the `quick-apply-flow-pagination` and `quick-profile-import` templates of Oracle's public CE bundle 2607.26.262300322, route `apply-flow` at `/apply/section/1`; chosen by class, never by text) and fills the standard application with the existing Oracle section machinery.
With no link the run stops with the Track 120 reason; a link that does not open the form stops with "the link from its Easy Apply application to its standard application did not open the application form"; both save a `step-transition` capture of the drawn flow with up to 12 redacted parts (`ORACLE_EASY_APPLY_PARTS`).
No block-by-block walker was built, and nothing is typed, uploaded, or accepted inside the flow.

Next step: a live run of job <run id> either reaches the standard application through the link (confirming it; then this bug resolves for that path) or saves a capture of the drawn flow with its parts, from which a block walker can be built.

## Refuted causes

- The Track 120 step-transition capture keeps the Easy Apply flow's markup for its adapter. Evidence: job <run id>'s capture 2026-12-02T03-13-13-453Z-job-step-transition was taken about 10 ms after the address changed to /easy-apply; its region is only the undrawn shell (form.quick-apply-flow__content with an empty div.apply-flow-page), its screenshot is a spinner, and its run trace holds only screencast frames up to that moment.

fixture: modelled (the undrawn Easy Apply shell captured 2026-12-02; the drawn profile-import and fixer screens, Oracle's standard-application link, and its route derived from Oracle's public CE bundle 2607.26.262300322)
