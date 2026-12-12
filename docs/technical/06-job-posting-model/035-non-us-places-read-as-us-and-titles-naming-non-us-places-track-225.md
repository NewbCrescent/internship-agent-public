In `extractLocations` (`packages/jobs/src/deterministic-extractor.ts`), a City, ST pair yields to a country named later in its own place group, so "Tel Aviv District,IL, Israel" is Israel and "Cork, CO,IE, Ireland" is Ireland, not Illinois and Colorado (Track 225).
A pair followed by "USA" or "United States" in the same group stays US, as does a pair with no country after it ("Paris, TX").
Each location remembers whether a labelled line (`Location:`, `Locations:`, `Office:`, `Work location:`, `Job list location:`) read it.
When the labelled lines state at least one country and none is the US, every US place read only from an unlabelled line is dropped, so a footer mailing address such as "101 Townsend St. San Francisco, CA 94107" or prose such as "HI, WE'RE BACK MARKET" no longer adds a US row beside "Office: London, United Kingdom".
A labelled line that states the US keeps the prose readings, and a labelled line that states no country (a bare "Remote") keeps them too.
`titleCountryCodes(title)` (exported from `@internship-agent/jobs`) reads the countries a posting title names: each piece after a dash or bar with spaces around it, or inside parentheses or brackets, is read as a location string is.
A piece counts only when one of its segments is a country name, a US state, a full Canadian province name, or a well-known city, so a bare "QC" or "ON" in a title is never Canada and an unknown city ("Ramat Gan") names nothing.
`TargetPosting` gains an optional `titleCountryCodes`, which `postingTargetDecision` fills from the stored title.
`judgeLocation(countryCodes, titleCountryCodes)` skips first when the title names places and none is the US, with the reason "Location: the title names <codes>, not the United States."; otherwise its three rules are unchanged.
A title naming the US among others ("… - Toronto or New York") falls through to the location rows.
Stored postings keep their old location rows until `pnpm backfill:extraction` re-extracts them (the manager's decision), while the title rule acts at the next target check.
Regressions: `testing-harness/jobs/non-us-places-track225.test.ts` (`pnpm test:jobs:fast`) and `testing-harness/agent/non-us-target-track225.integration.test.ts` (`pnpm test:agent:fit-refresh`), registered in `testing-harness/manifest.d/track-225.mjs`.
