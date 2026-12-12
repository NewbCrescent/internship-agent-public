// Track 227: an automatic run at an employer gh_jid page that shows no form is a closed posting when Greenhouse's board list for the site's board no longer lists the job; registered in a sidecar so no shared manifest line is edited.
export const descriptions = {
  "browser-run-lifecycle": "Track 227: also runs testing-harness/browser-worker/greenhouse-closed-board-track227.integration.test.ts: findGreenhouseBoardListing reports a gh_jid job gone only when a board answers 200 with a complete list whose jobs name this host with their own gh_jid and no board read lists the id (another host, no gh_jid, a short or malformed list, 404 on every board, a server error, or a failed request give no answer); an automatic run whose employer gh_jid page shows no form (Epic's empty error page, modelled) is a PostingClosed on that answer, while a listed id, an unconfirmed board, a failed or turned-off lookup, a found embed, a page without gh_jid, and a candidate-started run keep the no-form stop."
};
export const tests = {
  "browser-run-lifecycle": ["testing-harness/browser-worker/greenhouse-closed-board-track227.integration.test.ts"]
};
