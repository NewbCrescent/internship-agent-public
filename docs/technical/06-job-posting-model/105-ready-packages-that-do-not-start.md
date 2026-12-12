**Ready packages that do not start (Track 112).**
Each pass's start step takes every READY_FOR_REVIEW package with no live run, highest current AI fit first, with no per-pass limit.
`readyStartGate` (packages/agent/src/pipeline-orchestrator.ts) checks, in order: a skip by the candidate, a held requirement label, a verified and unblocked package, the target and the AI fit, a needs-review posting's AI fit, a live run, an automatic stop since the latest retry, AI requirement labels, an application link, the company cap and the company's limit on unsent automatic runs (Track 217), a sign-in-choices host wait (Track 155), a Workday sign-in or account wait, and an iCIMS account wait.
A package it passes over gets one timeline event saying why, logged again only when the reason changes or the package was prepared again.
"Not pursued for your target: …" and "Company cap: …" keep their wording; every other reason reads "Not started automatically: <reason>".
Examples: an iCIMS or Workday host held for the candidate (such as the CAPTCHA one posting met on a host's account step, which holds every posting on that host), a Workday site not signed in, a host whose apply page showed only sign-in choices and that you have not signed in to, a needs-review posting whose AI fit no longer says apply, requirement labels from rules, a held requirement label, an unverified package, or no application link.
A skip by the candidate, a live run, or an automatic stop since the latest retry gets no note; its own event says why.
The pass log lists each new note as "not started <company — title>: <reason>".
`pnpm pipeline:ready [--profile real|demo]` is read-only: it lists every ready package with "would start" or the reason, and a count per outcome; it opens the database read-only, takes no lock, and opens no browser.
`pnpm pipeline:run --skip-discovery` (under `xvfb-run -a env -u WAYLAND_DISPLAY` on the PC) then starts the ones that would start and notes the rest.
Prepared packages read "Verified package ready to apply." on the timeline since Track 112; older events keep "Verified package ready for candidate review.".
On 2026-11-30, 28 ready packages with no run were read from the real workspace: 15 held by an iCIMS host, 9 by the company cap, 3 by the AI fit skip line, and 1 by a Workday sign-in; none was starved.
