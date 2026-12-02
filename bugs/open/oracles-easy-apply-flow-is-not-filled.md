# Oracle's Easy Apply flow is not filled

Tenants with Oracle's Easy Apply ("quick apply"; first seen: Worthington Enterprises, job <run id>, read-only load 2026-12-01) lead from the quick email step (`/job/<id>/easy-apply/email`) to `/job/<id>/easy-apply`, a block-by-block flow (`quick-apply-flow`: `form.quick-apply-flow__content`, `quick-apply-flow-section` blocks, `quick-apply-flow-pagination`, a summary and fixer view at `/easy-apply/section/N/block/M`), possibly after a code step (`/easy-apply/pin`).
Routes and templates are from Oracle's public CE bundle 2607.26; the flow's real markup cannot be seen without typing an email.
Track 120 recognizes the flow (`oracleApplyScreenOf` "easy-apply") and stops with a fixed reason and a `step-transition` capture after the email (and any code) step, or before anything is typed when a run opens there.
Next step: build an Easy Apply walker from the capture the next live run saves.
fixture: modelled (routes and templates derived from the public CE bundle 2607.26)
