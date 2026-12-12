// Track 225: non-US places the extractor read as US, titles naming non-US places, and Jibe wrapper runs opening their noted iCIMS application; registered in a sidecar so no shared manifest line is edited.
export const descriptions = {
  "job-normalization-contracts": "Track 225: a City, ST pair whose place group goes on to name a country other than the US is not read as US (\"Tel Aviv District,IL, Israel\" is Israel, \"Cork, CO,IE, Ireland\" Ireland), a US place read from an unlabelled line is dropped when the posting's labelled location lines state countries and none is the US (a footer mailing address), and titleCountryCodes reads the countries a title's dash, bar, or parenthesized pieces name, counting a piece only when it holds a country name, a US state, a full province name, or a well-known city; the target skips a posting whose title names only non-US places.",
  "fit-refresh-order": "Track 225: also runs testing-harness/agent/non-us-target-track225.integration.test.ts: postingTargetDecision on deterministically ingested postings skips a London posting whose only US place is a footer mailing address and an Amsterdam-titled posting whose offices include New York, and keeps an Austin, TX posting.",
  "browser-run-lifecycle": "Track 225: also runs testing-harness/browser-worker/jibe-apply-address-track225.integration.test.ts: a run at a career-site wrapper page whose discovery recorded one iCIMS application address opens that address (a timeline note says so), so a wrapper page that draws no job no longer stops as no form; reserved hosts, ATS addresses, no note, two different noted applications, and a non-iCIMS note keep the wrapper address."
};
export const tests = {
  "job-normalization-contracts": ["testing-harness/jobs/non-us-places-track225.test.ts"],
  "fit-refresh-order": ["testing-harness/agent/non-us-target-track225.integration.test.ts"],
  "browser-run-lifecycle": ["testing-harness/browser-worker/jibe-apply-address-track225.integration.test.ts"]
};
