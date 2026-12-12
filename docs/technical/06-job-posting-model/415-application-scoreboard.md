**Application scoreboard.**
`pnpm pipeline:scoreboard [--profile real|demo] [--days N] [--json] [--no-save]` answers where applications get stuck and what the single biggest blocker is right now (`packages/agent/src/pipeline-scoreboard.ts`).
It opens the workspace database read-only, never reconciles holds, and never writes the database.
Its reads live in `packages/db/src/scoreboard-repository.ts`.
The funnel covers the last N UTC dates ending today (default 7, at most 90), one row per date and a total row.
Each job counts at most once per stage, on the first UTC date in the window it reached that stage, so the daily counts sum to the total.
Seen counts the distinct listing links in the discovery traces (`discovery-traces/<date>.jsonl`), on the first date each appears; a date with no trace file shows a dash.
Stored counts jobs created in the window.
Qualified counts a qualified and eligible match evaluated in the window, or a move to preparation.
QUALIFIED status changes are not logged as events, so a re-evaluation can move a job's qualified time into the window.
Ruled out counts a job whose current state is ruled out: not qualified (by its feedback skip reason, its not-qualified event, or the subjects of its failed findings, never their reason text), not pursued for the target, or held by a company cap.
Since Track 131 a ready job whose newest such event is the one-graduation-profile-per-company stop (`isYearHoldStop` in packages/agent `company-policy.ts`) is ruled out as "one graduation profile per company", like the company cap, and is not counted as requeued or still running.
Started counts the first browser run or run-start event, at submit counts a submission approval or a run that reached the submit step, and failed or held counts a started job that has a current hold.
Only confirmed submissions count: a submitted run with a recognized confirmation, or a checked employer receipt.
A plain status flip to SUBMITTED and the 2026-11-21 closed-dialog relabel ("Modal dialog closed after submit without errors") are not counted; they are reported as "marked submitted without confirmation".
The blocker board groups every currently held or paused application by its blocking cause and ranks the causes by how many applications each holds, then by how many it holds alone.
Questions group by the question-memory normalization, with the company's own name read as "the company", so different wordings of one question share a blocker.
Question labels keep their digits, so "Are you 18 or older?" and "Are you 21 or older?" are two blockers.
Stop and hold reasons group after their sites, numbers, quoted text, company name, and Playwright logs are removed.
A held run's stop reason comes only from a stop or hold event ("Automatic browser run waiting|needs you|failed|stopped: …", "Automatic submission failed: …", "Automatic submission held as a possible submission: …", "Application hold: …"), never from its start, restart, or retry note; without one, a paused run whose every question is answered shows "<ATS>: all questions answered; the run waits to be continued", another paused run "<ATS>: paused with no open question", and a failed run "<ATS>: browser run failed" (Track 78).
A link at a sentence's end leaves the period in place, so the reason still ends at its first sentence.
Workday history pauses show as "<section> history entry: <field>" (for example "education history entry: degree") or "<section> history row", never with the school or employer the entry names, so the same field on different entries is one blocker.
A sensitive pause shows as "a sensitive or self-identification question", never with its label.
Since Track 134 it shows with the self-identification field its label asks ("a sensitive or self-identification question (race or ethnicity)"; gender, race or ethnicity, veteran status, military service, disability, sexual orientation, transgender identity, or LGBTQ+ identity), and as "missing fact: <key>" when the saved answer that would settle it is missing (for example "missing fact: eeo_military_service"), never with its label, options, or a saved value.
The kinds are a question, a missing fact, a saved fact or saved answer that was not used, a document, a field to fix in the browser, a safeguard challenge, an automation fault, a stop, a hold at the submit step, and a submit that may have gone through.
Each blocker is marked "needs the candidate" (a question or a missing fact), "needs a fix" (an automation fault or a mapping gap), or "site safeguard" (a CAPTCHA or bot check, manual only).
Since Track 131 a stop that names a security check (Workday's "Security Check" page shown instead of the application, which shows only a Support ID) is a "site safeguard": the CAPTCHAs tab lists it with nothing to solve.
Since Track 133 a stop whose iCIMS consent box bundles a marketing opt-in the agent never accepts is "needs the candidate" (apply by hand if wanted), not a fix.
Since Track 213 a stop whose iCIMS residency box the saved address does not settle is "needs the candidate" (add the address on the profile page), not a fix.
Since Track 153 a stop on a page that shows only sign-in choices (Microsoft Careers' apply page) is "needs the candidate", held for the candidate as an `account-stop` (`isSignInChoicesStop` in packages/agent `application-holds.ts`), not a fix: the agent never signs in to third-party accounts, so only the candidate's own sign-in at that site clears it.
Since Track 124 a pause whose saved fact the deterministic rules leave to the candidate (`heldByRule`, set by the planner and by the stop re-check's refresh) is that question's "needs the candidate" blocker, not "saved fact not used".
Since Track 149 a pause with an unused saved fact whose label was read cut off at the 300-character limit (`isClippedLabel`) is the "needs a fix" blocker "question read cut off: <key>", not "saved fact not used": the words that decide the answer were never read, so the fix belongs to form recognition, not the mapping.
Since Track 152 a pause that kept its whole question text (`fullLabel`) is cut off only when that text reached its 4,000-character limit (`isQuestionCutOff`); older pauses keep the 300-character rule.
Since Track 85 a policy submit held as a possible submission is its own "waiting for a receipt" blocker (`AWAITING_RECEIPT_LABEL`), since every pass checks its receipt and it needs neither the candidate nor a fix, and the "Last pass" line counts such submits as "waiting for a receipt".
Since Track 173 an application held only because its AI fit is missing or out of date is its own "waiting for the AI fit" blocker, since every pass re-assesses those fits, nearest to submission first, and it needs neither the candidate nor a fix.
Since Track 100 a failed submit a CAPTCHA blocked after the click is the "site safeguard" blocker `CHALLENGE_NOT_SENT_LABEL`, and one that was never clicked the "needs a fix" blocker `NEVER_CLICKED_LABEL`, not a submit that may have gone through.
Since Track 212 a possible submission whose posting the target's text rules (`postingTargetDecision` under INTERNSHIP_AGENT_TARGET_TERM) now rule out, such as one stated as unpaid, is left off the board, out of the held count, and out of requeued or still running: it is never retried and needs no fix, its hold stays, and a trusted receipt still marks it submitted.
Since Track 144 a run held because the approved answers were no longer on the form at the submit click (the `form-changed` pause) is the "needs a fix" fault `<ATS>: ` followed by `FORM_CHANGED_LABEL`, held for the manager as an automation fault, not a candidate's "site safeguard": the site showed no challenge and nothing was clicked.
Since Track 129 a stop or wait that says a site rate-limited the agent's browser (HTTP 429, too many requests) is a "site safeguard" too.
A blocker's id is "b" and the first 10 hex characters of the sha256 of its kind and normalized cause, so it stays the same across runs and input order.
The output holds labels, counts, and company names only: never answers, offered options, drafts, decision values, confirmation text, saved fact values, or self-identification values.
A printed label that contains a value the candidate entered (profile identity and contact fields, coursework schools, current text and protected fact values, question-memory answers, current resume entry titles and links) is withheld as "(label withheld: it contains a saved candidate value)".
(Track 185) URLs in a stop reason are printed as `<site>`, so a saved value inside a URL does not withhold the label.
A withheld blocker groups by a hash of its original text, so identical originals still share one blocker and a stable id.
The values are matched as whole words in memory only; short numbers and generic answers such as yes or no are ignored, and they are never printed, logged, or stored.
Ruled-out reason heads are checked the same way.
Labels read back from an older snapshot and claim labels and release reasons read from the claims file are checked the same way before they print.
Blockers whose labels changed this way (history entries, sensitive questions, digits) get new ids, so the first run after the change shows them as cleared and new.
Each run saves a snapshot under `<workspace data>/scoreboard/` (folder mode 700, file mode 600) unless `--no-save`, prints what grew and shrank since the previous snapshot, and prunes snapshots older than 30 days and all but the newest 200.
Every pipeline pass (`pnpm pipeline:run`, the watcher's pass, and `pipeline:retry --start`) also builds the board with the same code at its end, after the hold refresh, saves its snapshot, prunes the folder the same way, and logs one line such as `Board: 3 applications held; top blockers: <label> 2, <label> 1 (snapshot saved)` (track 61).
That line lists at most three blockers, each label cut at 80 characters, and is never sent to Discord.
A board that cannot be built logs `Board: not refreshed (<error code>); the pass is unaffected.`, and a snapshot that cannot be saved ends the line with `(snapshot not saved: <code>)`; neither fails the pass.
So the 200-snapshot cap holds about a day of passes, and "Since the last scoreboard" in a manual run compares with the last pass's snapshot.
A fix track claims a blocker with `--claim <id> --track "<track>"`, which is refused for an id that is not on the current board.
A track holds one claim at a time and renews it by claiming it again; a claim with no renewal for 24 hours shows as stale and another track may take it over.
`--release <id> --reason "<text>"` gives the claim up with a stated reason, and `--done <id>` marks it finished.
Claims live in `scoreboard/claims.json` next to the snapshots, mode 600, written under a lock; release and done history is kept for 30 days and shown for 7.
The daily digest and the pass notice are unchanged: the candidate digest deliberately hides manager-owned holds, and a scoreboard line there would show internal fault blockers to the candidate.
