# Oracle's hidden-control checkboxes did not respond in time

After Tracks 103 and 104 the Oracle one-page forms fill their address, but
three paused Oracle runs of the 2026-11-29 pass (Corvane <run id> on job
<run id>, ibwujb tenant, grid release; <run id>; <run id>) are held by a
one-option checkbox question that paused with "the field did not respond in
time" (a 10-second field timeout). On <run id> it is the run's only pause.

Cause: Oracle Candidate Experience draws every checkbox as a native input
with no size beside the styled label that toggles it. The stop capture of
<run id> (2026-11-29T09-10-52-164Z, `pnpm run:evidence --run <run id>
--profile real`) shows a one-option multiselect question:
`input[type=checkbox].input-row__hidden-control#dq-option-<code>` followed by
`label.apply-flow-input-checkbox[for=dq-option-<code>]` holding
`span.apply-flow-input-checkbox__button` and the option text. The tenant's
public stylesheet (static.oracle.com oj-hcm-ce 2607.26 `main-minimal.css`,
read 2026-11-29) has
`.input-row__hidden-control { width:0; height:0; opacity:0; clip:rect(0, 0, 0, 0); position:absolute }`.
The agent's `setChecked` called Playwright's `setChecked` on that input,
which waits for the element to be visible (a non-empty box), so it waited out
its 10-second timeout and never clicked anything.
In the public CE bundle 2607.26 (`multiselect-form-element`, and the single
`checkbox-form-element` the same way) the input carries Knockout's `checked`
binding and the label has no click handler of its own, so one click on the
label toggles the input natively and the binding reads its change event.

Fix (Track 105, `packages/browser/src/handshake-executor.ts`): `setChecked`
on a checkbox or radio with no size reads the input first; a box already as
wanted is left alone (no click), otherwise its own visible `label[for]` (else
its enclosing label) is clicked once, and the input is read back until two
reads 200 ms apart show it as wanted; a box the site puts back pauses with
"the site did not keep the choice", never clicked again. Boxes with a size
keep Playwright's `setChecked`. A box the plan leaves unchecked gets a skip
decision and is never clicked. The self-identification decision rules
(Tracks 82, 90, 91) are unchanged; this is a fill fix only.

Regression: `pnpm test:browser:oracle-apply` scenario (20), with
`testing-harness/browser/fixtures/oracle-ce-checkbox.html` (fictional
labels). It fails on the old code with "the field did not respond in time"
after 10 s, no label clicked.

fixture: modelled (question markup captured 2026-11-29 from run <run id>'s stop capture; CSS captured 2026-11-29 from the tenant's public CE stylesheet 2607.26; Knockout behaviour derived from the public CE bundle 2607.26)

Stays open until a live Oracle run fills such a box.

Confirmed live 2026-11-29 (Track 107, read-only real database): after Track 105, Corvane <run id> (job <run id>, 10:43Z) checked the box (`dq-option-4`, stored decision `check`) and went on to the submit click, where Oracle's refusal named only the five pill questions (`pnpm run:evidence --run <run id> --profile real`); Vertiv <run id> (10:51Z) and Corvane <run id> (12:32Z) checked the same kind of box, and no Oracle run after 09:18Z paused on it.

## Refuted causes

- Oracle draws the box as a JET `oj-checkboxset` or `cx-checkbox` component. Evidence: the <run id> stop capture (2026-11-29T09-10-52-164Z) shows a native `input.input-row__hidden-control` beside `label.apply-flow-input-checkbox`, and the bundle's `multiselect-form-element` template draws exactly that.
- The label click toggled the box but the read-back saw another state. Evidence: on the old code the agent never clicked the label; the Track 105 revert run of `pnpm test:browser:oracle-apply` recorded no label click and no change event on the box before the 10-second timeout.
