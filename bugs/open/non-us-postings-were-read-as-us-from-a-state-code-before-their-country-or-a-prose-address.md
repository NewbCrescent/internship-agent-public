# Non-US postings were read as US from a state code before their country or a prose address

Found 2026-12-11 (Track 225, auto-fix loop) from board blocker bd5ac093230.

## Evidence

Qualcomm <run id> ("FY27 Intern - Software Engineering Intern - Ramat Gan") was prepared and run on 2026-12-11T06:14Z although it is in Israel.
Its current snapshot (captured 2026-12-11T05:56Z) starts `Location: ר"ג, Tel Aviv District,IL, Israel`.
Its stored `job_locations` row is raw "Tel Aviv District,IL", city "Tel Aviv District", region "IL", country_code "US", span 15–35, so `judgeLocation(["US"])` said apply.
A read-only scan of all 3540 current snapshots with a scratch copy of the extractor patched as in the fix changed 21 postings, each losing a spurious US row and keeping only its non-US country; no other posting changed.
A second path showed in the same scan: the City, ST pass also reads prose, so a footer mailing address ("via mail at 101 Townsend St. San Francisco, CA 94107"), "HI, WE'RE BACK MARKET" (HI read as Hawaii), "Data, IA", "MySQL, MS", "Undergraduate, MS", and "Frankfurt, DE" (DE read as Delaware) added a US row to postings whose labelled `Location:` and `Office:` lines state only non-US countries.
A title scan found 6 postings whose title names only non-US places while a US location row exists: Cloudflare <run id> and <run id> (London, UK), Cloudflare <run id> (Lisbon, PT), IMC <run id> (Sydney), IMC <run id> (Amsterdam; its offices include New York), and Palantir <run id> ("Forward Deployed Software Engineer, Internship - France", a New York fellowship for French Grandes Écoles students).
The title "… - Ramat Gan" names a city that is not in the well-known table, so the title alone cannot decide Qualcomm's posting; it was not added to the table.

fixture: captured 2026-12-11 (location lines of the real snapshots, read-only; tests use them with fictional companies)

## Cause

`extractLocations` (`packages/jobs/src/deterministic-extractor.ts`) first runs a City, ST regex over every line, labelled or prose.
"Tel Aviv District,IL" matches with IL read as Illinois and is stored as US; the later place-group pass skips the whole group because it overlaps that span, so the explicit country "Israel" after it is never read.
`judgeLocation` passes any posting with a US row, so one prose City, ST beside non-US labelled lines is enough to pass.

## Refuted causes

- The posting record had no location. Evidence: its snapshot (captured 2026-12-11T05:56Z) starts `Location: ר"ג, Tel Aviv District,IL, Israel`.
- The target's location rule is too lenient. Evidence: judgeLocation passed it because its stored job_locations row says US (raw "Tel Aviv District,IL", region IL); a row with the right country (IL) skips.
- locationCountryCodes misreads the line. Evidence: locationCountryCodes on that line gives IL (tsx probe 2026-12-11); only extractLocations' City, ST pre-pass reads US.

## Fix (Track 225)

A City, ST pair yields to a country named later in its own place group, unless that country is the US.
When the labelled location lines state at least one country and none is the US, US places read only from unlabelled lines are dropped.
`titleCountryCodes` (`packages/jobs`) reads the countries a title's dash, bar, or parenthesized pieces name, and `judgeLocation` (`packages/domain/src/application-target.ts`) skips a posting whose title names only non-US places ("Location: the title names <codes>, not the United States."); `postingTargetDecision` (`packages/agent/src/application-target.ts`) passes the title's codes.
Docs: `docs/technical/06-job-posting-model/035-non-us-places-read-as-us-and-titles-naming-non-us-places-track-225.md`.

Stored location rows change only after `pnpm backfill:extraction --profile real` (a dry run, then `--apply` after a backup, the manager's decision); the title rule acts at the next target check without a backfill.

## Affected postings (read-only, 2026-12-11)

City, ST before an explicit country on the labelled line: Qualcomm <run id> (Ramat Gan, IL; READY_FOR_REVIEW, stopped), Qualcomm <run id> (Haifa, IL; ANALYZING), Qualcomm <run id> (Cork, IE; QUALIFIED), KPN <run id> (Hilversum, NL; QUALIFIED), Bosch <run id> (Nieuwegein, NL; ANALYZING), MET Group <run id> (Madrid, ES; READY_FOR_REVIEW; one cancelled run <run id>).
A US place read from prose beside non-US labelled lines: Cloudflare <run id> (London; APPLYING, run <run id> paused-needs-input since 2026-11-27, no submit approval), Cloudflare <run id> (Lisbon; APPLYING, run <run id> paused-needs-input, started 2026-12-12T06:56Z, no submit approval; its questions include "Do you have permission to work in Portugal?"), Cloudflare <run id> (Lisbon), <run id> (London), <run id> (London) (QUALIFIED), Point72 <run id> (London/Paris/Hong Kong/Tokyo; READY_FOR_REVIEW), Back Market <run id> (Paris; NOT_QUALIFIED), Wavestone <run id>, <run id>, <run id> (Puteaux, FR; ANALYZING), SAS <run id>, <run id> (Frankfurt, DE; ANALYZING), Bosch <run id>, <run id> (Vénissieux, FR; ANALYZING), MSD <run id> (Boxmeer, NL; ANALYZING).
Title names only non-US places while a US office is listed (the title rule acts at the next target check): IMC <run id> (Sydney), <run id> (Amsterdam) (both NOT_QUALIFIED), Palantir <run id> ("… - France", New York fellowship for French students; QUALIFIED).
The two paused Cloudflare runs (<run id>, <run id>) are non-US applications in flight; whether to cancel them is the manager's decision.

## Regression

`testing-harness/jobs/non-us-places-track225.test.ts` (`pnpm test:jobs:fast`): the Tel Aviv, Haifa, Cork, Hilversum, and Madrid lines read their own countries, US controls are unchanged, a footer mailing address is dropped beside non-US labelled lines, `titleCountryCodes` cases, and the target's title rule.
`testing-harness/agent/non-us-target-track225.integration.test.ts` (`pnpm test:agent:fit-refresh`): `postingTargetDecision` on deterministically ingested postings skips a London posting with a footer US address and an Amsterdam-titled posting with a New York office, and keeps an Austin, TX posting.
Both are registered in `testing-harness/manifest.d/track-225.mjs`.
