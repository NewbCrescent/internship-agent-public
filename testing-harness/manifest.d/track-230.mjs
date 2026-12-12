// Track 230: Workable's job board shown at a closed posting's address is never read as a form; registered in a sidecar so no shared manifest line is edited.
export const descriptions = {
  "browser-run-lifecycle": "Track 230: also runs testing-harness/browser-worker/workable-closed-board-track230.integration.test.ts: workableJobBoardShown reads Workable's job board (its *-filter_input lists, no application field) only on apply.workable.com; findWorkableJobListing reports a Workable job gone only when its public job endpoint answers 404 (200 with the same shortcode is listed; another status, a redirect, a malformed body, another shortcode, a failed request, or a non-posting address give no answer, the last with no request); an automatic run whose page shows the board (modelled on Digital Control run 6073d2bf) is a PostingClosed on a 404 and otherwise the no-form stop, a candidate-started run stops without asking, nothing is filled or saved, and the pipeline records a stop instead of a paused run."
};
export const tests = {
  "browser-run-lifecycle": ["testing-harness/browser-worker/workable-closed-board-track230.integration.test.ts"]
};
