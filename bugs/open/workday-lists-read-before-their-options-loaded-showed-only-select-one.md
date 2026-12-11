# Workday lists read before their options loaded showed only Select One

Philips (Workday run <run id>) and Proofpoint (Workday run <run id>) paused on the education Degree list with "No degree option on this Workday site fits … Options: Select One."
The same tenants' degree lists do load on other runs: Philips runs <run id>, <run id>, <run id>, <run id>, <run id>, <run id>, <run id>, <run id>, and <run id> chose "Bachelor", and Proofpoint run <run id> chose "Bachelor of Arts (B.A)".
The trace of run <run id> shows the opened list holding only "Select One" about 200 ms after the click.

Cause: `settleWorkdayOptions` (`packages/browser/src/ats/workday-lists.ts`) returned as soon as two reads 150 ms apart agreed on a non-empty list, and a list holding only its "Select One" prompt row counted as non-empty, so the list was read before its options loaded.

Fix (Track 141): a read showing only the list's prompt row ("Select One", "Select…", "Please select", "--") does not count as settled; the list is read again until a real option appears or the 5 s run out.
Regression: `testing-harness/browser-worker/saved-fact-reuse-track141.test.ts` (scripted reads).

Pending live verification: a Philips or Proofpoint Workday walk (for example `pnpm pipeline:retry --run <run id>`) must pick the bachelor's option.
Still pending (2026-12-08, Track 206): runs <run id> (2026-11-30) and <run id> (2026-12-02) were walked before Track 141's fix and not since; every Workday run created after 2026-12-03 that reached a degree list filled it (26 decisions, none showing only Select One).

fixture: modelled (the load timing is modelled with scripted reads; the trace of <run id> captured the placeholder-only list)

## Refuted causes

- These Workday sites offer no bachelor's option. Evidence: Philips runs <run id>, <run id> and others chose "Bachelor"; Proofpoint run <run id> chose "Bachelor of Arts (B.A)".
- Tokio Marine's degree pause is the same load race. Evidence: its stored question (run <run id>) lists 12 loaded options including "DXPF2.Bachelor of Arts", so its list had loaded; chooseDegreeOption asks there because a second Bachelor-of-Arts option exists in the unshown part, the deliberate rule in application-history.test.ts. Track 206 then took a reference-coded and a plain spelling of the same degree as one answer (bugs/open/workday-degree-lists-offering-a-coded-and-a-plain-spelling-of-the-same-degree-asked-the-candidate.md).
